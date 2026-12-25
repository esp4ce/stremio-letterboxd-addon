import type { FastifyRequest, FastifyReply } from 'fastify';
import { verifyUserToken, type UserTokenPayload } from '../lib/jwt.js';
import { clearSessionCookie, clearUnseenSessionCookie, readSessionToken, readUnseenSessionToken } from '../lib/session-cookie.js';
import { corsOrigins } from '../config/index.js';
import { findUserById, isMember, type Member, type User } from '../db/repositories/user.repository.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

declare module 'fastify' {
  interface FastifyRequest {
    userPayload?: UserTokenPayload;
    /** Set by sessionMiddleware: always an account with a Letterboxd identity. */
    sessionUser?: Member;
    /** Set by accountSessionMiddleware: any Stremboxd Account, with or without Letterboxd. */
    accountUser?: User;
    /** Set by traktboxdMemberMiddleware: the account the Traktboxd site shows as signed in. */
    traktboxdMember?: User;
  }
}

/**
 * Defence in depth against CSRF on cookie sessions: SameSite=Lax already keeps the cookie away
 * from cross-site requests, this rejects any write that claims a foreign origin.
 */
export function isForeignWrite(request: FastifyRequest): boolean {
  if (!MUTATING_METHODS.has(request.method)) return false;
  const origin = request.headers.origin;
  return Boolean(origin && !corsOrigins.includes(origin));
}

/** The account a session token signs in to, while the token was issued after its last sign-out. */
async function accountOfToken(token: string): Promise<{ payload: UserTokenPayload; user: User } | null> {
  const payload = await verifyUserToken(token);
  const user = payload ? findUserById(payload.sub) : null;
  // iat has second resolution: a token minted in the revocation's second is rejected too.
  if (!payload || !user || (payload.iat ?? 0) <= user.session_epoch) return null;
  return { payload, user };
}

export async function authMiddleware(
  request: FastifyRequest,
  reply: FastifyReply
) {
  const authHeader = request.headers.authorization;

  if (!authHeader?.startsWith('Bearer ')) {
    return reply.status(401).send({ error: 'Missing authorization header' });
  }

  const token = authHeader.slice(7);
  const payload = await verifyUserToken(token);

  if (!payload) {
    return reply.status(401).send({ error: 'Invalid or expired token' });
  }

  request.userPayload = payload;
}

/**
 * Authenticates any Stremboxd Account, with or without Letterboxd, for the /unseen pages: from
 * the Unseen session cookie, or from a Bearer token (pages that still hold it in memory). Same
 * revocation and Origin rules as sessionMiddleware.
 */
export async function accountSessionMiddleware(request: FastifyRequest, reply: FastifyReply) {
  await optionalAccountSessionMiddleware(request, reply);
  if (reply.sent) return;
  if (!request.accountUser) return reply.status(401).send({ error: 'Invalid or expired session', code: 'NO_SESSION' });
}

/**
 * accountSessionMiddleware for a route that also serves a member not signed in to Unseen:
 * `request.accountUser` stays unset without a valid session. A foreign-origin write is still refused.
 */
export async function optionalAccountSessionMiddleware(request: FastifyRequest, reply: FastifyReply) {
  const bearer = request.headers.authorization?.startsWith('Bearer ') ? request.headers.authorization.slice(7) : null;
  if (!bearer && isForeignWrite(request)) return reply.status(403).send({ error: 'Forbidden origin' });

  const token = bearer ?? readUnseenSessionToken(request);
  const session = token ? await accountOfToken(token) : null;
  if (!session) {
    if (!bearer && token) clearUnseenSessionCookie(reply);
    return;
  }
  request.userPayload = session.payload;
  request.accountUser = session.user;
}

/**
 * The Letterboxd account signed in on Stremboxd in this browser (its sb_session cookie), or null.
 * Read only, never cleared: Unseen leaves the Stremboxd session as it is.
 */
export async function readStremboxdSessionMember(request: FastifyRequest): Promise<Member | null> {
  const token = readSessionToken(request);
  const session = token ? await accountOfToken(token) : null;
  return session && isMember(session.user) ? session.user : null;
}

/**
 * The member a request of the Traktboxd site is for: the Stremboxd Account signed in on the
 * account pages, or else the one signed in on Stremboxd itself in this browser. Trakt signs nobody
 * in, so there is no session of its own to open. Everything the site asks goes by this one rule,
 * paying included: what is paid for is the account the site shows. Answers 401 to nobody.
 *
 * A write that claims a foreign origin is refused before anyone is looked for, whatever it sends
 * to sign in with: the cookie of Stremboxd is read below even where a Bearer token was sent, so a
 * token, valid or not, is no leave to skip the check here.
 */
export async function traktboxdMemberMiddleware(request: FastifyRequest, reply: FastifyReply) {
  if (isForeignWrite(request)) return reply.status(403).send({ error: 'Forbidden origin' });
  await optionalAccountSessionMiddleware(request, reply);
  if (reply.sent) return;
  const user = request.accountUser ?? (await readStremboxdSessionMember(request));
  if (!user) return reply.status(401).send({ error: 'No active session', code: 'NO_SESSION' });
  request.traktboxdMember = user;
}

/**
 * A Stremboxd Account created from Stremio or Nuvio gets no Letterboxd feature
 * until a Letterboxd identity is linked. The session stays valid: it is not cleared.
 */
function sendNoLetterboxd(reply: FastifyReply) {
  return reply.status(401).send({ error: 'This account has no Letterboxd identity', code: 'NO_LETTERBOXD' });
}

/**
 * Authenticates the configuration UI from the httpOnly session cookie.
 * Use for browser-facing routes; authMiddleware stays for Bearer API clients.
 */
export async function sessionMiddleware(
  request: FastifyRequest,
  reply: FastifyReply
) {
  const bearerToken = request.headers.authorization?.startsWith('Bearer ')
    ? request.headers.authorization.slice(7)
    : null;

  // A bearer token can only be attached by JS that already has it, so it
  // carries no cross-site-request-forgery risk the way a cookie does — the
  // Origin check below only matters for the cookie path.
  if (bearerToken) {
    const payload = await verifyUserToken(bearerToken);
    if (!payload) {
      return reply.status(401).send({ error: 'Invalid or expired session', code: 'NO_SESSION' });
    }

    const user = findUserById(payload.sub);
    if (!user || (payload.iat ?? 0) <= user.session_epoch) {
      return reply.status(401).send({ error: 'Invalid or expired session', code: 'NO_SESSION' });
    }

    if (!isMember(user)) return sendNoLetterboxd(reply);
    request.userPayload = payload;
    request.sessionUser = user;
    return;
  }

  if (isForeignWrite(request)) {
    return reply.status(403).send({ error: 'Forbidden origin' });
  }

  const token = readSessionToken(request);

  if (!token) {
    return reply.status(401).send({ error: 'No active session', code: 'NO_SESSION' });
  }

  const payload = await verifyUserToken(token);

  if (!payload) {
    clearSessionCookie(reply);
    return reply
      .status(401)
      .send({ error: 'Invalid or expired session', code: 'NO_SESSION' });
  }

  const user = findUserById(payload.sub);

  // A token is only good while it was issued after the user's revocation
  // cut-off, so signing out invalidates it server-side and not just locally.
  // iat has second resolution, so a token minted in the same wall-clock
  // second as the revocation must also be rejected (fail closed on ties).
  if (!user || (payload.iat ?? 0) <= user.session_epoch) {
    clearSessionCookie(reply);
    return reply
      .status(401)
      .send({ error: 'Invalid or expired session', code: 'NO_SESSION' });
  }

  if (!isMember(user)) return sendNoLetterboxd(reply);
  request.userPayload = payload;
  request.sessionUser = user;
}
