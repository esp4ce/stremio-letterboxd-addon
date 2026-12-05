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

// Public lists were reloaded (up to 10 upstream pages) whenever a request came more
// than 5 minutes after the last load: ~26 upstream calls a minute, ~90% from Tier 1.
// Tier 1 installs (no password) now refresh a list every 6 hours; signed-in members
// keep the 5-minute refresh.

let listCalls = 0;

const server = setupServer(
  http.all('*/auth/token', () =>
    HttpResponse.json({ access_token: 'test-access-token', token_type: 'Bearer', expires_in: 3600, refresh_token: 'test-refresh-token' }),
  ),
  http.get('*/list/:id/entries', () => {
    listCalls++;
    return HttpResponse.json({
      items: [1, 2].map((n) => ({
        rank: n,
        film: makeWatchlistFilm({ id: `ff${n}`, name: `Film ${n}`, links: [{ type: 'imdb', id: `tt200000${n}`, url: '' }] }),
      })),
    });
  }),
  http.get('*/list/:id', ({ params }) => HttpResponse.json({ id: params['id'], name: 'A list', filmCount: 2 })),
  http.get('https://v3-cinemeta.strem.io/*', () => HttpResponse.json({}, { status: 404 })),
);

const LIST_ID = 'freshL1';
const HOUR = 60 * 60 * 1000;
const cached = { metas: [{ id: 'tt2000001', type: 'movie', name: 'Film 1' }] };

let app: FastifyInstance;
let user: User;

/** Puts the list in the cache as if it had been loaded `ageMs` ago. */
function cacheListLoadedAgo(ageMs: number) {
  publicListCache.set(cacheKeyPublicList(LIST_ID, false), cached as never, { start: performance.now() - ageMs });
}

async function requestAndSettle(url: string) {
  const res = await app.inject({ method: 'GET', url });
  expect(res.statusCode).toBe(200);
  await inflightCatalog(cacheKeyPublicList(LIST_ID, false));
}

beforeAll(async () => {
  initDb();
  configure({ clientId: catalogConfig.clientId, clientSecret: catalogConfig.clientSecret, userAgent: catalogConfig.userAgent });
  server.listen({ onUnhandledRequest: 'bypass' });
  app = await buildApp();
  await app.ready();
  user = createUser({ letterboxdId: 'list-freshness-member', letterboxdUsername: 'listfresh', refreshToken: 'test-refresh-token' });
});

afterAll(async () => {
  server.close();
  await app.close();
  closeDb();
});

beforeEach(() => {
  listCalls = 0;
  publicListCache.clear();
});

const tier1Url = () =>
  `/${encodeConfig({ c: { popular: false, top250: false }, l: [LIST_ID], r: false })}/catalog/movie/letterboxd-list-${LIST_ID}.json`;
const tier2Url = () => `/stremio/${user.id}/catalog/movie/letterboxd-list-${LIST_ID}.json`;

describe('public list refresh', () => {
  it('a Tier 1 install does not reload a list loaded an hour ago', async () => {
    cacheListLoadedAgo(HOUR);

    await requestAndSettle(tier1Url());

    expect(listCalls).toBe(0);
  });

  it('a Tier 1 install reloads a list loaded more than 6 hours ago', async () => {
    cacheListLoadedAgo(7 * HOUR);

    await requestAndSettle(tier1Url());

    expect(listCalls).toBe(1);
  });

  it('a signed-in member still reloads a list loaded an hour ago', async () => {
    cacheListLoadedAgo(HOUR);

    await requestAndSettle(tier2Url());

    expect(listCalls).toBe(1);
  });
});
