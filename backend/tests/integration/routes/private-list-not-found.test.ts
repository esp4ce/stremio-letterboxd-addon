import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import { configure } from '@esp4ce/letterboxd-client';
import type { FastifyInstance } from 'fastify';
import { makeWatchlistFilm } from '../../helpers/msw-server.js';
import { buildApp } from '../../../src/app.js';
import { initDb, closeDb } from '../../../src/db/index.js';
import { createUser, type User } from '../../../src/db/repositories/user.repository.js';
import { allCaches } from '../../../src/lib/cache.js';
import { encodeConfig } from '../../../src/lib/config-encoding.js';
import { catalogConfig } from '../../../src/config/index.js';

// A member's private list is first asked for without their session: that answers 404,
// then the member's session loads it. The 404 was asked again on every request,
// ~2.5 upstream calls a minute in prod. It is now remembered for an hour.

const PRIVATE_LIST = 'privL1';
let publicListCalls = 0;

const entries = () =>
  HttpResponse.json({
    items: [1, 2].map((n) => ({
      rank: n,
      film: makeWatchlistFilm({ id: `pf${n}`, name: `Film ${n}`, links: [{ type: 'imdb', id: `tt300000${n}`, url: '' }] }),
    })),
  });

const server = setupServer(
  http.post('*/auth/token', async ({ request }) => {
    const body = await request.text();
    const token = body.includes('client_credentials') ? 'app-token' : 'member-token';
    return HttpResponse.json({ access_token: token, token_type: 'Bearer', expires_in: 3600, refresh_token: 'test-refresh-token' });
  }),
  http.get('*/list/:id/entries', ({ request }) => {
    if (request.headers.get('authorization') === 'Bearer member-token') return entries();
    publicListCalls++;
    return HttpResponse.json({ code: 'NotFound' }, { status: 404 });
  }),
  http.get('*/list/:id', ({ params }) => HttpResponse.json({ id: params['id'], name: 'A list', filmCount: 2 })),
  http.get('https://v3-cinemeta.strem.io/*', () => HttpResponse.json({}, { status: 404 })),
);

let app: FastifyInstance;
let user: User;

beforeAll(async () => {
  initDb();
  configure({ clientId: catalogConfig.clientId, clientSecret: catalogConfig.clientSecret, userAgent: catalogConfig.userAgent });
  server.listen({ onUnhandledRequest: 'bypass' });
  app = await buildApp();
  await app.ready();
  user = createUser({ letterboxdId: 'private-list-member', letterboxdUsername: 'privlist', refreshToken: 'test-refresh-token' });
});

afterAll(async () => {
  server.close();
  await app.close();
  closeDb();
});

beforeEach(() => {
  publicListCalls = 0;
  for (const { cache } of allCaches) cache.clear();
});

const tier2Url = () => `/stremio/${user.id}/catalog/movie/letterboxd-list-${PRIVATE_LIST}.json`;
const tier1Url = () =>
  `/${encodeConfig({ c: { popular: false, top250: false }, l: [PRIVATE_LIST], r: false })}/catalog/movie/letterboxd-list-${PRIVATE_LIST}.json`;

describe('private list', () => {
  it('a member sees their private list, asked without their session only once', async () => {
    for (let i = 0; i < 3; i++) {
      const res = await app.inject({ method: 'GET', url: tier2Url() });
      expect(res.statusCode).toBe(200);
      expect(res.json().metas.map((m: { id: string }) => m.id)).toEqual(['tt3000001', 'tt3000002']);
    }

    expect(publicListCalls).toBe(1);
  });

  it('a Tier 1 install asks for a list that does not exist only once', async () => {
    for (let i = 0; i < 3; i++) {
      const res = await app.inject({ method: 'GET', url: tier1Url() });
      expect(res.statusCode).toBe(200);
      expect(res.json().metas).toEqual([]);
    }

    expect(publicListCalls).toBe(1);
  });
});
