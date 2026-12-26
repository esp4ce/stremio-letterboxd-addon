import {
  AuthenticatedClient,
  createAuthenticatedClient,
  refreshAccessToken,
  UpstreamError,
} from '../letterboxd/letterboxd.client.js';
import { getDecryptedRefreshToken, holdsLetterboxd, updateUser, wasSeenSupporter, type Member } from '../../db/repositories/user.repository.js';
import { forgetSessionRejection, isSessionRejectionKept, keepSessionRejection } from '../../db/repositories/rejected-session.repository.js';
import { forgetKeptSession, keepSession, keptSessionOf } from '../../db/repositories/kept-session.repository.js';
import { createCache, userClientCache, watchedImdbCache, cacheMetrics } from '../../lib/cache.js';
import { throttled } from '../../lib/retry.js';
import { callTokenEndpoint } from '../../lib/token-endpoint.js';
import { knownSupporterAccess } from '../billing/billing.service.js';
import { currentRequestContext } from '../../lib/request-context.js';
import { createChildLogger } from '../../lib/logger.js';
import { getImdbId } from './catalog.service.js';

export class SessionExpiredError extends Error {
  constructor(userId: string) {
    super(`Session expired for user ${userId}`);
    this.name = 'SessionExpiredError';
  }
}

/**
 * Whether a renewal for this account is asked with priority. What is held of its access is the
 * answer; when nothing is held yet, an account once seen as a Supporter is taken as one until its
 * access is next read: a backend that just started knows of nobody, and has the most to renew.
 */
const isSupporterForNow = (userId: string): boolean => knownSupporterAccess(userId) ?? wasSeenSupporter(userId);

const logger = createChildLogger('user-client-service');

// ─── Authenticated client factory (with LRU token cache) ─────────────────────

/**
 * Create authenticated Letterboxd client for a user.
 * Reuses a cached token if still valid (60s margin), otherwise refreshes.
 * All calls are throttled to respect rate limits.
 */
export async function createClientForUser(user: Member): Promise<AuthenticatedClient> {
  // Check cached client — reuse if token still valid (60s margin)
  const cached = userClientCache.get(user.id);
  if (cached && cached.expiresAt > Date.now() + SESSION_MARGIN_MS) {
    cacheMetrics.tokenHits++;
    logger.debug({ userId: user.id }, 'Token cache hit');
    return throttledClient(cached.client);
  }
  cacheMetrics.tokenMisses++;

  const kept = clientOfKeptSession(user);
  if (kept) return throttledClient(kept);

  // A Board asks for dozens of catalogs at once: they all share one refresh. Of the same Letterboxd
  // account only: one linked in place of another never waits on the other's.
  const key = `${user.id} ${user.letterboxd_id}`;
  let refresh = refreshesInFlight.get(key);
  if (!refresh) {
    refresh = refreshClient(user).finally(() => refreshesInFlight.delete(key));
    refreshesInFlight.set(key, refresh);
  }
  return throttledClient(await refresh);
}

/** By account and Letterboxd account. */
const refreshesInFlight = new Map<string, Promise<AuthenticatedClient>>();

/**
 * Letterboxd left the account: its session, what was kept against it and the watched films read
 * with it are dropped from memory. A renewal still under way puts nothing back (see refreshClient).
 */
export function forgetLetterboxdSession(userId: string): void {
  userClientCache.delete(userId);
  rejectedRefreshes.delete(userId);
  watchedImdbCache.delete(userId);
}

// A refresh token upstream rejected stays rejected until the member signs in again, which
// stores a new one: until then each of their requests would ask again, on the endpoint
// upstream limits most. Keyed by the stored (encrypted) token, so a new sign-in retries.
const REJECTED_REFRESH_TTL_MS = 60 * 60 * 1000;
const rejectedRefreshes = createCache<{ token: string | null; until: number }>({
  maxSize: 2000,
  ttl: REJECTED_REFRESH_TTL_MS,
});

function isKnownRejected(user: Member): boolean {
  const rejected = rejectedRefreshes.get(user.id);
  return rejected?.token === user.encrypted_refresh_token && Date.now() < rejected.until;
}

/**
 * Whether using the member's session now would ask upstream nothing: it rejected that session
 * within the hour, and a renewal is held back until the hour is over. For whoever decides whether
 * a write is worth trying; what is told of the session is isSessionKnownRejected, below.
 */
export function isRenewalHeldBack(user: Member): boolean {
  return isKnownRejected(user);
}

/**
 * Whether upstream is known to have rejected the member's stored session, without asking it: true
 * from the rejection until they sign in again. The rejection is kept in the database, so neither a
 * restart nor the hour above forgets it. It is not what holds a renewal back: that stays the hour
 * above, in memory, and a renewal is asked of upstream again once it has passed.
 */
export function isSessionKnownRejected(user: Member): boolean {
  return isKnownRejected(user) || isSessionRejectionKept(user);
}

/**
 * Trades the member's refresh token for a new client and caches it. Upstream takes its time: when
 * it answers, the account may no longer hold that Letterboxd account. Nothing is then stored, in
 * the database or in memory, neither now nor when the client renews its session by itself later:
 * the token of an unlinked account is never written back, and its client is never the one the
 * Letterboxd account linked next is handed.
 */
async function refreshClient(user: Member): Promise<AuthenticatedClient> {
  if (isKnownRejected(user)) throw new SessionExpiredError(user.id);
  const refreshToken = getDecryptedRefreshToken(user);
  const stillHeld = () => holdsLetterboxd(user.id, user.letterboxd_id);
  let tokens;
  try {
    tokens = await callTokenEndpoint('refresh_token', () => refreshAccessToken(refreshToken), { priority: isSupporterForNow(user.id) });
  } catch (err) {
    if (
      err instanceof UpstreamError &&
      (err.status === 400 || err.status === 401) &&
      typeof err.body === 'object' &&
      err.body !== null &&
      (err.body as Record<string, unknown>)['error'] === 'invalid_grant'
    ) {
      logger.warn({ userId: user.id }, 'Refresh token invalid — session expired');
      if (!stillHeld()) throw new SessionExpiredError(user.id);
      // The session that token was given has run out, or it would have been used: nothing of it is kept.
      forgetKeptSession(user.id);
      rejectedRefreshes.set(user.id, {
        token: user.encrypted_refresh_token,
        until: Date.now() + REJECTED_REFRESH_TTL_MS,
      });
      // The only place a rejection is kept: of the token that was sent, not of one stored since.
      if (user.encrypted_refresh_token !== null) keepSessionRejection(user.id, user.encrypted_refresh_token);
      throw new SessionExpiredError(user.id);
    }
    throw err;
  }

  const held = stillHeld();
  // Upstream took the session: whatever was kept against it is over, also when the token stays the same.
  if (held) forgetSessionRejection(user.id);

  // Update stored refresh token if it changed
  if (held && tokens.refresh_token !== refreshToken) {
    updateUser(user.id, {
      refreshToken: tokens.refresh_token,
      tokenExpiresAt: new Date(Date.now() + tokens.expires_in * 1000),
    });
  }

  const client = clientOfSession(user, tokens.access_token, tokens.refresh_token, Date.now() + tokens.expires_in * 1000, held);
  logger.debug({ userId: user.id }, 'Token cache miss — refreshed');

  return client;
}

/** A session this close to its end is not used: it is renewed instead. */
const SESSION_MARGIN_MS = 60_000;

/**
 * The client of a session upstream gave the member. While the account holds that Letterboxd
 * account, the session is held in memory and kept in the database until it expires, so that a
 * restart does not have it renewed; so is the one the client renews by itself later.
 */
function clientOfSession(user: Member, session: string, refreshToken: string, expiresAt: number, held: boolean): AuthenticatedClient {
  const hold = (heldSession: string, until: number) => {
    userClientCache.set(user.id, { client, expiresAt: until });
    keepSession(user.id, heldSession, until);
  };
  const client: AuthenticatedClient = createAuthenticatedClient(session, refreshToken, user.letterboxd_id, (newTokens) => {
    if (!holdsLetterboxd(user.id, user.letterboxd_id)) return;
    const until = Date.now() + newTokens.expires_in * 1000;
    updateUser(user.id, { refreshToken: newTokens.refresh_token, tokenExpiresAt: new Date(until) });
    hold(newTokens.access_token, until);
  }, { priority: () => isSupporterForNow(user.id) });
  if (held) hold(session, expiresAt);
  return client;
}

/**
 * The client of the session kept for the member, when it has time left: a backend that restarted
 * asks upstream for no renewal. Null when nothing is kept for the token the account holds, when
 * upstream is known to have rejected that token, or when the account no longer holds that
 * Letterboxd account.
 */
function clientOfKeptSession(user: Member): AuthenticatedClient | null {
  if (isKnownRejected(user)) return null;
  const kept = keptSessionOf(user);
  if (!kept || kept.expiresAt <= Date.now() + SESSION_MARGIN_MS) return null;
  if (!holdsLetterboxd(user.id, user.letterboxd_id)) return null;
  logger.debug({ userId: user.id }, 'Token cache miss — kept session used');
  return clientOfSession(user, kept.session, getDecryptedRefreshToken(user), kept.expiresAt, true);
}

/**
 * The client with every call throttled. The cache holds the bare client, so a reused
 * one must be wrapped too: unwrapped, its calls skipped the shared limits altogether.
 */
function throttledClient(client: AuthenticatedClient): AuthenticatedClient {
  return new Proxy(client, {
    get(target, prop) {
      const val = target[prop as keyof AuthenticatedClient];
      if (typeof val !== 'function') return val;
      return (...args: unknown[]) => {
        const context = currentRequestContext();
        if (context) context.memberCalls++;
        return throttled(() => (val as (...a: unknown[]) => Promise<unknown>).apply(target, args));
      };
    },
  });
}

// ─── Watched IMDb IDs (cached 5 min) ─────────────────────────────────────────

/**
 * Get the set of IMDb IDs the user has watched (cached 5 min).
 */
export async function getWatchedImdbIds(user: Member): Promise<Set<string>> {
  const cached = watchedImdbCache.get(user.id);
  if (cached) return cached.ids;

  const client = await createClientForUser(user);
  const ids = new Set<string>();
  let cursor: string | undefined;
  let page = 0;

  do {
    page++;
    const watched = await client.getFilms({
      member: user.letterboxd_id,
      memberRelationship: 'Watched',
      perPage: 100,
      cursor,
    });
    for (const film of watched.items) {
      const imdb = getImdbId(film);
      if (imdb) ids.add(imdb);
    }
    cursor = watched.cursor;
  } while (cursor && page < 10);

  // Read for a Letterboxd account the member unlinked meanwhile: given to who asked, kept for nobody.
  if (holdsLetterboxd(user.id, user.letterboxd_id)) watchedImdbCache.set(user.id, { ids });
  logger.debug({ userId: user.id, count: ids.size }, 'Watched IMDb IDs cached');
  return ids;
}
