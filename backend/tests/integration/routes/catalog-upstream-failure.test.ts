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
import { userCatalogCache } from '../../../src/lib/cache.js';
import { resetUpstreamCooldown } from '../../../src/lib/retry.js';
import { catalogConfig } from '../../../src/config/index.js';

// Upstream answers an IP-level rate limit with this Cloudflare body (error 1015), trimmed.
const RATE_LIMITED = { status: 429, error_code: 1015, error_name: 'rate_limited', retryable: true, retry_after: 30 };

let watchlistRateLimited = false;

const server = setupServer(
  http.all('*/auth/token', () =>
    HttpResponse.json({ access_token: 'test-access-token', token_type: 'Bearer', expires_in: 3600, refresh_token: 'test-refresh-token' }),
  ),
  http.get('*/member/:id/watchlist', () => {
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
  resetUpstreamCooldown();
});

beforeEach(() => {
  watchlistRateLimited = false;
  resetUpstreamCooldown();
  userCatalogCache.clear();
});

describe('authenticated catalog when upstream rate-limits us', () => {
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
  });

  it('answers with an error, not an empty catalog, when it has nothing to fall back on', async () => {
    watchlistRateLimited = true;

    const res = await app.inject({ method: 'GET', url: url() });

    // Stremio hides a row whose catalog comes back empty; an error keeps it on the board.
    expect(res.statusCode).toBe(503);
    expect(res.headers['retry-after']).toBeDefined();
    expect(res.headers['cache-control']).toBe('no-store');
  });
});
