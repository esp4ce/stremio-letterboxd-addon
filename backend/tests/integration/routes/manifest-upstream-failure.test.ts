import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import { configure } from '@esp4ce/letterboxd-client';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../../src/app.js';
import { initDb, closeDb } from '../../../src/db/index.js';
import { createUser, updateUserPreferences, type User } from '../../../src/db/repositories/user.repository.js';
import { userListsCache } from '../../../src/lib/cache.js';
import { resetUpstreamCooldown } from '../../../src/lib/retry.js';
import { catalogConfig } from '../../../src/config/index.js';

// Upstream answers an IP-level rate limit with this Cloudflare body (error 1015), trimmed.
const RATE_LIMITED = { status: 429, error_code: 1015, error_name: 'rate_limited', retryable: true, retry_after: 30 };

let listsRateLimited = false;

const server = setupServer(
  http.all('*/auth/token', () =>
    HttpResponse.json({ access_token: 'test-access-token', token_type: 'Bearer', expires_in: 3600, refresh_token: 'test-refresh-token' }),
  ),
  http.get('*/lists', () => {
    if (listsRateLimited) return HttpResponse.json(RATE_LIMITED, { status: 429 });
    return HttpResponse.json({
      items: [
        { id: 'list-old', name: 'Old list', filmCount: 10 },
        { id: 'list-new', name: 'New list', filmCount: 4 },
      ],
    });
  }),
);

let app: FastifyInstance;
let userSeq = 0;

function memberWithLists(): User {
  userSeq++;
  const user = createUser({ letterboxdId: `manifest-failure-${userSeq}`, letterboxdUsername: `mf${userSeq}`, refreshToken: 'test-refresh-token' });
  updateUserPreferences(user.id, {
    catalogs: { watchlist: true, diary: false, friends: false, popular: false, top250: false, likedFilms: false, recommended: false },
    ownLists: ['list-old', 'list-new'],
    externalLists: [],
    catalogOrder: ['letterboxd-list-list-old', 'letterboxd-watchlist', 'letterboxd-list-list-new'],
  });
  return user;
}

const catalogIds = (body: { catalogs: Array<{ id: string }> }) => body.catalogs.map((c) => c.id);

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
  resetUpstreamCooldown();
});

beforeEach(() => {
  listsRateLimited = false;
  resetUpstreamCooldown();
  userListsCache.clear();
});

describe('member manifest when upstream rate-limits us', () => {
  it('keeps every catalog, in the member order, from the last lists it loaded', async () => {
    const user = memberWithLists();
    const healthy = await app.inject({ method: 'GET', url: `/stremio/${user.id}/manifest.json` });
    expect(catalogIds(healthy.json())).toEqual([
      'letterboxd-list-list-old',
      'letterboxd-watchlist',
      'letterboxd-list-list-new',
      'letterboxd-search',
    ]);

    // The lists go past their freshness while upstream starts rate-limiting us.
    const key = `lists:${user.letterboxd_id}`;
    userListsCache.set(key, userListsCache.get(key)!, { ttl: 1 });
    await new Promise((r) => setTimeout(r, 5));
    listsRateLimited = true;

    const res = await app.inject({ method: 'GET', url: `/stremio/${user.id}/manifest.json` });

    // A manifest missing the lists makes Stremio drop their board positions, and put
    // them back at the very bottom of the board once they reappear.
    expect(res.statusCode).toBe(200);
    expect(catalogIds(res.json())).toEqual(catalogIds(healthy.json()));
    expect(res.json().catalogs.map((c: { name: string }) => c.name)).toContain('New list');
  });

  it('refuses to answer rather than hand Stremio a manifest without the member lists', async () => {
    const user = memberWithLists();
    listsRateLimited = true;

    const res = await app.inject({ method: 'GET', url: `/stremio/${user.id}/manifest.json` });

    expect(res.statusCode).toBe(503);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['retry-after']).toBeDefined();
  });
});
