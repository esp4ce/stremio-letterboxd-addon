import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import { configure } from '@esp4ce/letterboxd-client';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../../src/app.js';
import { initDb, closeDb } from '../../../src/db/index.js';
import {
  createUser,
  updateUserPreferences,
  type User,
  type UserPreferences,
} from '../../../src/db/repositories/user.repository.js';
import { catalogConfig } from '../../../src/config/index.js';

// The member token endpoint is the scarce upstream budget. A member who shows neither
// actions nor ratings gets no streams, so asking for their token is pure waste.

let memberTokenCalls = 0;

const server = setupServer(
  http.post('*/auth/token', async ({ request }) => {
    const body = await request.text();
    if (body.includes('grant_type=refresh_token')) memberTokenCalls++;
    return HttpResponse.json({
      access_token: 'test-access-token',
      token_type: 'Bearer',
      expires_in: 3600,
      refresh_token: 'test-refresh-token',
    });
  }),
  // Film lookups find nothing: the streams are empty either way, only the token matters.
  http.get(/\/(film|films|search)(\/|\?|$)/, ({ request }) => {
    if (request.url.includes('cinemeta')) return undefined;
    return HttpResponse.json({ items: [] });
  }),
);

const basePrefs: UserPreferences = {
  catalogs: { watchlist: true, diary: false, friends: false, popular: false, top250: false, likedFilms: false, recommended: false },
  ownLists: [],
  externalLists: [],
};

let app: FastifyInstance;
let hidden: User;
let defaults: User;

beforeAll(async () => {
  initDb();
  configure({ clientId: catalogConfig.clientId, clientSecret: catalogConfig.clientSecret, userAgent: catalogConfig.userAgent });
  server.listen({ onUnhandledRequest: 'bypass' });
  app = await buildApp();
  await app.ready();
  hidden = createUser({ letterboxdId: 'stream-hidden-member', letterboxdUsername: 'streamhidden', refreshToken: 'test-refresh-token' });
  updateUserPreferences(hidden.id, { ...basePrefs, showActions: false, showRatings: false });
  defaults = createUser({ letterboxdId: 'stream-default-member', letterboxdUsername: 'streamdefault', refreshToken: 'test-refresh-token' });
});

beforeEach(() => {
  memberTokenCalls = 0;
});

afterAll(async () => {
  server.close();
  await app.close();
  closeDb();
});

describe('stream route and the member token', () => {
  it('asks for no member token when the member shows neither actions nor ratings', async () => {
    const res = await app.inject({ method: 'GET', url: `/stremio/${hidden.id}/stream/movie/tt1234567.json` });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ streams: [] });
    expect(memberTokenCalls).toBe(0);
  });

  it('still uses the member token for a member without saved preferences', async () => {
    const res = await app.inject({ method: 'GET', url: `/stremio/${defaults.id}/stream/movie/tt1234567.json` });

    expect(res.statusCode).toBe(200);
    expect(memberTokenCalls).toBe(1);
  });
});
