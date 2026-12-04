import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import { configure } from '@esp4ce/letterboxd-client';
import type { FastifyInstance } from 'fastify';
import { makeWatchlistFilm } from '../../helpers/msw-server.js';
import { buildApp } from '../../../src/app.js';
import { initDb, closeDb } from '../../../src/db/index.js';
import { createUser, type User } from '../../../src/db/repositories/user.repository.js';
import { inflightCatalog } from '../../../src/modules/stremio/catalog/catalog-loader.js';
import { cacheKeyWatchlist } from '../../../src/modules/stremio/catalog/catalog-cache-keys.js';
import { userCatalogCache, invalidateUserCatalogs } from '../../../src/lib/cache.js';
import { catalogConfig } from '../../../src/config/index.js';

// Upstream answers an IP-level rate limit with this Cloudflare body (error 1015), trimmed.
const RATE_LIMITED = { status: 429, error_code: 1015, error_name: 'rate_limited', retryable: true, retry_after: 30 };

let watchlistRateLimited = false;
let watchlistCalls = 0;

const server = setupServer(
  http.all('*/auth/token', () =>
    HttpResponse.json({ access_token: 'test-access-token', token_type: 'Bearer', expires_in: 3600, refresh_token: 'test-refresh-token' }),
  ),
  http.get('*/member/:id/watchlist', () => {
    watchlistCalls++;
    if (watchlistRateLimited) return HttpResponse.json(RATE_LIMITED, { status: 429 });
    return HttpResponse.json({
      items: [1, 2, 3].map((n) =>
        makeWatchlistFilm({ id: `f${n}`, name: `Film ${n}`, links: [{ type: 'imdb', id: `tt000000${n}`, url: '' }] }),
      ),
    });
  }),
  // Cinemeta enrichment: nothing to add.
  http.get('https://v3-cinemeta.strem.io/*', () => HttpResponse.json({}, { status: 404 })),
);

let app: FastifyInstance;
let user: User;
const url = () => `/stremio/${user.id}/catalog/movie/letterboxd-watchlist.json`;

beforeAll(async () => {
  initDb();
  configure({ clientId: catalogConfig.clientId, clientSecret: catalogConfig.clientSecret, userAgent: catalogConfig.userAgent });
  server.listen({ onUnhandledRequest: 'bypass' });
  app = await buildApp();
  await app.ready();
  user = createUser({ letterboxdId: 'upstream-failure-member', letterboxdUsername: 'upstreamfailure', refreshToken: 'test-refresh-token' });
});

afterAll(async () => {
  server.close();
  await app.close();
  closeDb();
});

beforeEach(() => {
  watchlistRateLimited = false;
  watchlistCalls = 0;
  userCatalogCache.clear();
  invalidateUserCatalogs(user.id);
});

describe('authenticated catalog when upstream rate-limits us', () => {
  it('reloads the watchlist after the member changed it, even across a restart', async () => {
    await app.inject({ method: 'GET', url: url() });
    await inflightCatalog(cacheKeyWatchlist(user.id, true));
    const callsBefore = watchlistCalls;

    invalidateUserCatalogs(user.id);
    userCatalogCache.clear();
    await app.inject({ method: 'GET', url: url() });

    expect(watchlistCalls).toBe(callsBefore + 1);
  }, 20_000);

  it('does not reload a recent watchlist from upstream after a restart', async () => {
    await app.inject({ method: 'GET', url: url() });
    await inflightCatalog(cacheKeyWatchlist(user.id, true));
    const callsBefore = watchlistCalls;

    userCatalogCache.clear(); // a restart: nothing left in memory

    const res = await app.inject({ method: 'GET', url: url() });

    expect(res.json().metas).toHaveLength(3);
    expect(watchlistCalls).toBe(callsBefore);
  }, 20_000);

  it('still serves the watchlist after a restart while upstream rate-limits us', async () => {
    await app.inject({ method: 'GET', url: url() });
    await inflightCatalog(cacheKeyWatchlist(user.id, true));

    userCatalogCache.clear(); // a restart: nothing left in memory
    watchlistRateLimited = true;

    const res = await app.inject({ method: 'GET', url: url() });

    expect(res.statusCode).toBe(200);
    expect(res.json().metas.map((m: { id: string }) => m.id)).toEqual(['tt0000001', 'tt0000002', 'tt0000003']);
  }, 20_000);

  it('keeps serving the last watchlist it loaded instead of an empty row', async () => {
    const first = await app.inject({ method: 'GET', url: url() });
    expect(first.json().metas).toHaveLength(3);
    await inflightCatalog(cacheKeyWatchlist(user.id, true));

    // The copy goes past its freshness while upstream starts rate-limiting us.
    const key = cacheKeyWatchlist(user.id, true);
    userCatalogCache.set(key, userCatalogCache.get(key)!, { ttl: 1 });
    await new Promise((r) => setTimeout(r, 5));
    watchlistRateLimited = true;

    const res = await app.inject({ method: 'GET', url: url() });

    expect(res.statusCode).toBe(200);
    expect(res.json().metas.map((m: { id: string }) => m.id)).toEqual(['tt0000001', 'tt0000002', 'tt0000003']);
  }, 20_000);

  it('never turns a rate limit into a server error when it has nothing to fall back on', async () => {
    watchlistRateLimited = true;

    const res = await app.inject({ method: 'GET', url: url() });

    expect(res.statusCode).toBe(200);
    expect(res.json().metas).toEqual([]);
    expect(res.headers['cache-control']).toBeUndefined();
  }, 20_000);
});
