import type { FastifyReply } from 'fastify';
import { installUrlOf } from '../../lib/install-url.js';
import { resumeWatchedLibrary } from '../../db/repositories/watched-library.repository.js';
import {
  authenticateWithPassword,
  getCurrentUser,
  createAuthenticatedClient,
  UpstreamError,
  TwoFactorRequiredError,
} from '../letterboxd/letterboxd.client.js';
import {
  upsertUser,
  getUserPreferences,
  type CreateUserInput,
  type Member,
  type UserPreferences,
} from '../../db/repositories/user.repository.js';
import { signUserToken } from '../../lib/jwt.js';
import { createChildLogger } from '../../lib/logger.js';
import { ENTITLED_SESSION_TTL_SECONDS } from '../../lib/entitlement.js';
import { getEntitlement } from '../billing/billing.service.js';
import { isTransientUpstreamError, withRateLimitRetry } from '../../lib/retry.js';
import { callTokenEndpoint } from '../../lib/token-endpoint.js';

const logger = createChildLogger('auth-service');

export interface AuthResult {
  userToken?: string; // present only when the session isn't persisted server-side (see below)
  entitled: boolean;
  persisted: boolean; // entitled AND the user opted into a persistent session

  manifestUrl: string;
  user: {
    id: string;
    username: string;
    displayName: string | null;
  };
  lists: Array<{
    id: string;
    name: string;
    filmCount: number;
    description?: string;
  }>;
  preferences: UserPreferences | null;
}

export class AuthenticationError extends Error {
  constructor(
    message: string,
    public code: string,
    /** Set with RATE_LIMITED: how long the member should wait before trying again. */
    public retryAfterSeconds?: number
  ) {
    super(message);
    this.name = 'AuthenticationError';
  }
}

const LOGIN_RETRY_DELAY_MS = 1_000;
// Suggested wait when upstream rate-limits us without saying for how long.
const DEFAULT_RETRY_AFTER_SECONDS = 30;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One upstream call made for a login. A 429 is retried with backoff, like the catalog
 * traffic; any other transient failure (5xx, network) gets one more try.
 */
async function callForLogin<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await withRateLimitRetry(fn);
  } catch (error) {
    if (!isTransientUpstreamError(error) || isRateLimit(error)) throw error;
    await sleep(LOGIN_RETRY_DELAY_MS);
    return withRateLimitRetry(fn);
  }
}

/**
 * The password grant. Not retried on a 429: upstream blocks its token endpoint for about
 * a minute, so a retry seconds later fails too (see callTokenEndpoint).
 */
async function requestLoginTokens(username: string, password: string, totp?: string) {
  const grant = () => callTokenEndpoint('password', () => authenticateWithPassword(username, password, totp));
  try {
    return await grant();
  } catch (error) {
    if (!isTransientUpstreamError(error) || isRateLimit(error)) throw error;
    await sleep(LOGIN_RETRY_DELAY_MS);
    return grant();
  }
}

function isRateLimit(error: unknown): error is InstanceType<typeof UpstreamError> {
  return error instanceof UpstreamError && error.status === 429;
}

function retryAfterSecondsOf(error: InstanceType<typeof UpstreamError>): number {
  const body = (error as { body?: unknown }).body;
  if (typeof body === 'object' && body !== null) {
    const seconds = (body as Record<string, unknown>)['retry_after'];
    if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);
  }
  return DEFAULT_RETRY_AFTER_SECONDS;
}

/** The member-facing error for a transient upstream failure, or null when it is not one. */
function upstreamFailure(error: unknown): AuthenticationError | null {
  if (isRateLimit(error)) {
    const retryAfterSeconds = retryAfterSecondsOf(error);
    return new AuthenticationError(
      `Letterboxd is limiting requests right now. Please try again in ${retryAfterSeconds} seconds.`,
      'RATE_LIMITED',
      retryAfterSeconds
    );
  }
  if (isTransientUpstreamError(error)) {
    return new AuthenticationError(
      'Letterboxd is not responding right now. Please try again in a minute.',
      'UPSTREAM_UNAVAILABLE'
    );
  }
  return null;
}

/** Writes an AuthenticationError as the member-facing JSON reply: Retry-After when it has a wait. */
export function sendAuthenticationError(reply: FastifyReply, statusCode: number, error: AuthenticationError) {
  if (error.retryAfterSeconds !== undefined) {
    reply.header('Retry-After', String(error.retryAfterSeconds));
  }
  return reply.status(statusCode).send({
    error: error.message,
    code: error.code,
    ...(error.retryAfterSeconds !== undefined && { retryAfterSeconds: error.retryAfterSeconds }),
  });
}

/**
 * Answers a transient upstream refusal (429, the token-endpoint limiter, 5xx, network)
 * with the same 503 as /auth/login. Returns false, sending nothing, for any other error.
 */
export function sendUpstreamFailure(reply: FastifyReply, error: unknown): boolean {
  const failure = upstreamFailure(error);
  if (!failure) return false;
  sendAuthenticationError(reply, 503, failure);
  return true;
}

/** A Letterboxd account the member proved they hold, with the tokens its password gave. */
export interface LetterboxdSignIn {
  member: { id: string; username: string; displayName: string | null };
  tokens: { access_token: string; refresh_token: string; expires_in: number };
}

/**
 * Checks a Letterboxd username and password (and 2FA code), and reads the account they open.
 * Throws AuthenticationError with the member-facing code. Writes nothing.
 */
export async function authenticateLetterboxd(username: string, password: string, totp?: string): Promise<LetterboxdSignIn> {
  // What the member typed as their identifier is never logged: many type their e-mail address.
  logger.info({ has2fa: !!totp }, 'Login attempt');

  let tokens;
  try {
    tokens = await requestLoginTokens(username, password, totp);
  } catch (error) {
    if (error instanceof TwoFactorRequiredError) {
      throw new AuthenticationError(
        '2FA required',
        '2FA_REQUIRED'
      );
    }
    if (error instanceof UpstreamError) {
      if (error.status === 401 || error.status === 400) {
        logger.warn('Invalid credentials');
        throw new AuthenticationError(
          'Invalid username or password',
          'INVALID_CREDENTIALS'
        );
      }
    }
    const failure = upstreamFailure(error);
    if (failure) {
      logger.warn({ code: failure.code, retryAfterSeconds: failure.retryAfterSeconds }, 'Authentication unavailable upstream');
      throw failure;
    }
    logger.error({ err: error }, 'Authentication failed');
    throw new AuthenticationError(
      'Authentication service unavailable',
      'SERVICE_ERROR'
    );
  }

  let letterboxdUser;
  try {
    letterboxdUser = await callForLogin(() => getCurrentUser(tokens.access_token));
    logger.info({ letterboxdId: letterboxdUser.member.id }, 'Letterboxd user profile received');
  } catch (error) {
    const failure = upstreamFailure(error);
    if (failure) throw failure;
    logger.error({ err: error }, 'Failed to fetch user profile');
    throw new AuthenticationError(
      'Failed to fetch user profile',
      'PROFILE_ERROR'
    );
  }

  return {
    member: {
      id: letterboxdUser.member.id,
      username: letterboxdUser.member.username,
      displayName: letterboxdUser.member.displayName ?? null,
    },
    tokens,
  };
}

/** The Letterboxd profile and refresh token a sign-in stores on the account. */
export function letterboxdInputOf({ member, tokens }: LetterboxdSignIn): CreateUserInput {
  return {
    letterboxdId: member.id,
    letterboxdUsername: member.username,
    letterboxdDisplayName: member.displayName ?? undefined,
    refreshToken: tokens.refresh_token,
    tokenExpiresAt: new Date(Date.now() + tokens.expires_in * 1000),
  };
}

/** Signs the member in to the Stremboxd Account of this Letterboxd account, created on first sign-in. */
export function recordLetterboxdSignIn(signIn: LetterboxdSignIn): Member {
  const user = upsertUser(letterboxdInputOf(signIn));
  resumeWatchedLibrary(user.id);
  return user;
}

export async function loginUser(
  username: string,
  password: string,
  totp?: string,
  rememberMe = true,
  /** Whether a person on the site is signing in: see installUrlOf (lib/install-url.ts). */
  onSite = false
): Promise<AuthResult> {
  const signIn = await authenticateLetterboxd(username, password, totp);
  const { tokens } = signIn;
  const letterboxdUser = { member: signIn.member };
  const user = recordLetterboxdSignIn(signIn);

  // A login is rare and decides the cookie TTL, so always ask Polar.
  const entitled = await getEntitlement(user.id, { fresh: true });
  // Entitlement unlocks a persistent cookie; the user still has to opt in.
  const persisted = entitled && rememberMe;

  const signedToken = await signUserToken(
    {
      userId: user.id,
      letterboxdId: user.letterboxd_id,
      username: user.letterboxd_username,
    },
    persisted ? ENTITLED_SESSION_TTL_SECONDS : undefined
  );

  let lists: AuthResult['lists'] = [];
  try {
    const client = createAuthenticatedClient(
      tokens.access_token,
      tokens.refresh_token,
      letterboxdUser.member.id
    );
    const listsResponse = await client.getUserLists({ perPage: 50 });
    lists = listsResponse.items.map((l) => ({
      id: l.id,
      name: l.name,
      filmCount: l.filmCount,
      ...(l.description ? { description: l.description } : {}),
    }));
  } catch (error) {
    logger.warn({ err: error, letterboxdId: letterboxdUser.member.id }, 'Failed to fetch user lists during login');
  }

  const preferences = getUserPreferences(user);

  const manifestUrl = installUrlOf(user.id, { mayIssue: onSite && !entitled });

  logger.info(
    { letterboxdId: letterboxdUser.member.id },
    'Login successful'
  );

  return {
    userToken: persisted ? undefined : signedToken,
    entitled,
    persisted,
    manifestUrl,
    user: {
      id: user.id,
      username: user.letterboxd_username,
      displayName: user.letterboxd_display_name,
    },
    lists,
    preferences,
    // Internal field, stripped by the route before the response is sent —
    // see auth.routes.ts. Needed there to set the cookie for entitled users.
    _cookieToken: signedToken,
  } as AuthResult & { _cookieToken: string };
}
