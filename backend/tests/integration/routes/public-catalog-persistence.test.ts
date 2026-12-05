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
import { cacheKeyPublicList } from '../../../src/modules/stremio/catalog/catalog-cache-keys.js';
import { publicListCache } from '../../../src/lib/cache.js';
import { encodeConfig } from '../../../src/lib/config-encoding.js';
import { catalogConfig } from '../../../src/config/index.js';

// Lists are served from the public catalog cache, which lived only in memory: every
// restart emptied it, upstream rate-limited the reload, and the list vanished from the
// member's board (prod: 132 empty catalogs in 13 minutes, none served from a copy).

const RATE_LIMITED = { status: 429, error_code: 1015, error_name: 'rate_limited', retryable: true, retry_after: 30 };

let rateLimited = false;
let listCalls = 0;

const server = setupServer(
  http.all('*/auth/token', () =>
    HttpResponse.json({ access_token: 'test-access-token', token_type: 'Bearer', expires_in: 3600, refresh_token: 'test-refresh-token' }),
  ),
  http.get('*/list/:id/entries', () => {
    listCalls++;
    if (rateLimited) return HttpResponse.json(RATE_LIMITED, { status: 429 });
    return HttpResponse.json({
      items: [1, 2].map((n) => ({
        rank: n,
        film: makeWatchlistFilm({ id: `lf${n}`, name: `List Film ${n}`, links: [{ type: 'imdb', id: `tt100000${n}`, url: '' }] }),
      })),
    });
  }),
  http.get('*/list/:id', ({ params }) => {
    if (rateLimited) return HttpResponse.json(RATE_LIMITED, { status: 429 });
    return HttpResponse.json({ id: params['id'], name: 'A list', filmCount: 2 });
  }),
  http.get('https://v3-cinemeta.strem.io/*', () => HttpResponse.json({}, { status: 404 })),
);

const LIST_ID = 'persistL1';
const ids = (body: { metas: Array<{ id: string }> }) => body.metas.map((m) => m.id);

let app: FastifyInstance;
let user: User;

/** Loads the list once, waits for the load to land, then simulates a restart. */
async function loadThenRestart(url: string) {
  const first = await app.inject({ method: 'GET', url });
  expect(ids(first.json())).toEqual(['tt1000001', 'tt1000002']);
  await inflightCatalog(cacheKeyPublicList(LIST_ID, false));
  await inflightCatalog(cacheKeyPublicList(LIST_ID, true));
  publicListCache.clear(); // a restart: nothing left in memory
}

beforeAll(async () => {
  initDb();
  configure({ clientId: catalogConfig.clientId, clientSecret: catalogConfig.clientSecret, userAgent: catalogConfig.userAgent });
  server.listen({ onUnhandledRequest: 'bypass' });
  app = await buildApp();
  await app.ready();
  user = createUser({ letterboxdId: 'public-persist-member', letterboxdUsername: 'publicpersist', refreshToken: 'test-refresh-token' });
});

afterAll(async () => {
  server.close();
  await app.close();
  closeDb();
});

beforeEach(() => {
  rateLimited = false;
  listCalls = 0;
  publicListCache.clear();
});

describe('lists across a restart', () => {
  it('a member list still shows while upstream rate-limits us', async () => {
    const url = `/stremio/${user.id}/catalog/movie/letterboxd-list-${LIST_ID}.json`;
    await loadThenRestart(url);
    rateLimited = true;

    const res = await app.inject({ method: 'GET', url });

    expect(res.statusCode).toBe(200);
    expect(ids(res.json())).toEqual(['tt1000001', 'tt1000002']);
  }, 30_000);

  it('a fresh copy is served after a restart without asking upstream again', async () => {
    const url = `/${encodeConfig({ c: { popular: false, top250: false }, l: [LIST_ID], r: false })}/catalog/movie/letterboxd-list-${LIST_ID}.json`;
    await loadThenRestart(url);
    const callsBefore = listCalls;

    const res = await app.inject({ method: 'GET', url });

    expect(ids(res.json())).toEqual(['tt1000001', 'tt1000002']);
    expect(listCalls).toBe(callsBefore);
  }, 30_000);
});
