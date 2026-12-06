import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import { configure } from '@esp4ce/letterboxd-client';
import type { FastifyInstance } from 'fastify';

// Every log line of the app lands in one spy, root logger and module loggers alike.
const { info } = vi.hoisted(() => ({ info: vi.fn() }));
vi.mock('../../../src/lib/logger.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/lib/logger.js')>();
  const fake: Record<string, unknown> = {};
  const log = new Proxy(fake, {
    get: (_t, prop) => (prop === 'info' ? info : prop === 'child' ? () => log : prop === 'level' ? 'info' : vi.fn()),
  });
  return { ...actual, logger: log, createChildLogger: () => log };
});

import { makeWatchlistFilm } from '../../helpers/msw-server.js';
import { buildApp } from '../../../src/app.js';
import { initDb, closeDb } from '../../../src/db/index.js';
import { createUser } from '../../../src/db/repositories/user.repository.js';
import { userCatalogCache, userClientCache } from '../../../src/lib/cache.js';
import { catalogConfig } from '../../../src/config/index.js';

// What decides the next change (5–6 Dec): which requests ask for a member token, and
// whether they then use it upstream. Lines must carry no member identity.

const RATE_LIMITED = { status: 429, error_code: 1015, error_name: 'rate_limited', retryable: true, retry_after: 30 };
let tokenRateLimited = false;

const server = setupServer(
  http.all('*/auth/token', () =>
    tokenRateLimited
      ? HttpResponse.json(RATE_LIMITED, { status: 429 })
      : HttpResponse.json({ access_token: 'a', token_type: 'Bearer', expires_in: 3600, refresh_token: 'test-refresh-token' }),
  ),
  http.get('*/member/:id/watchlist', () =>
    HttpResponse.json({
      items: [makeWatchlistFilm({ id: 'f1', name: 'Film 1', links: [{ type: 'imdb', id: 'tt0000001', url: '' }] })],
    }),
  ),
  http.get('https://v3-cinemeta.strem.io/*', () => HttpResponse.json({}, { status: 404 })),
);

let app: FastifyInstance;

beforeAll(async () => {
  initDb();
  configure({ clientId: catalogConfig.clientId, clientSecret: catalogConfig.clientSecret, userAgent: catalogConfig.userAgent });
  server.listen({ onUnhandledRequest: 'bypass' });
  app = await buildApp();
  await app.ready();
});

afterAll(async () => {
  server.close();
  await app.close();
  closeDb();
});

beforeEach(() => {
  info.mockClear();
  userCatalogCache.clear();
  userClientCache.clear();
});

const lines = (message: string) =>
  info.mock.calls.filter((c) => c[1] === message).map((c) => c[0] as Record<string, unknown>);

const watchlist = (userId: string) => app.inject({ method: 'GET', url: `/stremio/${userId}/catalog/movie/letterboxd-watchlist.json` });

describe('token endpoint logging', () => {
  it('logs each token call with its grant, outcome and the kind of request behind it, never who', async () => {
    const user = createUser({ letterboxdId: 'tlog-1', letterboxdUsername: 'tlogone', refreshToken: 'test-refresh-token' });

    await watchlist(user.id);

    const calls = lines('Token endpoint call');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ grant: 'refresh_token', outcome: 'ok', trigger: 'catalog' });
    expect(Object.keys(calls[0]!).sort()).toEqual(['grant', 'ms', 'outcome', 'trigger']);
  });

  it('says on the request whether it refreshed a token, and how many member calls followed', async () => {
    const user = createUser({ letterboxdId: 'tlog-2', letterboxdUsername: 'tlogtwo', refreshToken: 'test-refresh-token' });

    await watchlist(user.id);
    const [first] = lines('Request completed');
    expect(first).toMatchObject({ tokenRefresh: true, memberCalls: 1 });

    info.mockClear();
    userCatalogCache.clear();
    await watchlist(user.id);
    const [second] = lines('Request completed');
    expect(second).not.toHaveProperty('tokenRefresh');
  });

  it('tells a call upstream rate-limited from one held back during the block', async () => {
    tokenRateLimited = true;
    const first = createUser({ letterboxdId: 'tlog-3a', letterboxdUsername: 'tlogthreea', refreshToken: 'test-refresh-token' });
    const second = createUser({ letterboxdId: 'tlog-3b', letterboxdUsername: 'tlogthreeb', refreshToken: 'test-refresh-token' });

    await watchlist(first.id);
    await watchlist(second.id);

    expect(lines('Token endpoint call').map((l) => l['outcome'])).toEqual(['rate_limited', 'blocked']);
  });
});
