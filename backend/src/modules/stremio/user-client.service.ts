import {
  AuthenticatedClient,
  createAuthenticatedClient,
  refreshAccessToken,
  UpstreamError,
} from '../letterboxd/letterboxd.client.js';
import { getDecryptedRefreshToken, holdsLetterboxd, updateUser, type Member } from '../../db/repositories/user.repository.js';
import { forgetSessionRejection, isSessionRejectionKept, keepSessionRejection } from '../../db/repositories/rejected-session.repository.js';
import { createCache, userClientCache, watchedImdbCache, cacheMetrics } from '../../lib/cache.js';
import { throttled } from '../../lib/retry.js';
import { callTokenEndpoint } from '../../lib/token-endpoint.js';
import { currentRequestContext } from '../../lib/request-context.js';
import { createChildLogger } from '../../lib/logger.js';
import { getImdbId } from './catalog.service.js';

export class SessionExpiredError extends Error {
  constructor(userId: string) {
    super(`Session expired for user ${userId}`);
    this.name = 'SessionExpiredError';
  }
}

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
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    cacheMetrics.tokenHits++;
    logger.debug({ userId: user.id }, 'Token cache hit');
    return throttledClient(cached.client);
  }
  cacheMetrics.tokenMisses++;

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
    tokens = await callTokenEndpoint('refresh_token', () => refreshAccessToken(refreshToken));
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

  const expiresAt = Date.now() + tokens.expires_in * 1000;

  const client = createAuthenticatedClient(
    tokens.access_token,
    tokens.refresh_token,
    user.letterboxd_id,
    (newTokens) => {
      if (!stillHeld()) return;
      updateUser(user.id, {
        refreshToken: newTokens.refresh_token,
        tokenExpiresAt: new Date(Date.now() + newTokens.expires_in * 1000),
      });
      // Update cache with new expiry on token refresh
      userClientCache.set(user.id, {
        client,
        expiresAt: Date.now() + newTokens.expires_in * 1000,
      });
    },
  );

  if (held) userClientCache.set(user.id, { client, expiresAt });
  logger.debug({ userId: user.id }, 'Token cache miss — refreshed');

  return client;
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
