import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import { configure } from '@esp4ce/letterboxd-client';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../../src/app.js';
import { initDb, closeDb } from '../../../src/db/index.js';
import { createUser, type User } from '../../../src/db/repositories/user.repository.js';
import { catalogConfig } from '../../../src/config/index.js';

// A film page's Letterboxd extras are optional. When upstream rate-limits us, the page
// must come back at once with what Cinemeta gives, not after 7s of retries that hold
// the slots member catalogs are waiting on.

const RATE_LIMITED = { status: 429, error_code: 1015, error_name: 'rate_limited', retryable: true, retry_after: 30 };
let filmCalls = 0;

const server = setupServer(
  http.all('*/auth/token', () =>
    HttpResponse.json({ access_token: 'test-access-token', token_type: 'Bearer', expires_in: 3600, refresh_token: 'test-refresh-token' }),
  ),
  http.get('https://v3-cinemeta.strem.io/meta/movie/:id', ({ params }) => {
    const id = String(params['id']).replace(/\.json$/, '');
    return HttpResponse.json({ meta: { id, type: 'movie', name: 'Rate Limited Film', year: '2020', releaseInfo: '2020' } });
  }),
  // Every upstream film lookup (external id, search, film, statistics) is rate-limited.
  http.get(/\/(film|films|search)(\/|\?|$)/, ({ request }) => {
    if (request.url.includes('cinemeta')) return undefined;
    filmCalls++;
    return HttpResponse.json(RATE_LIMITED, { status: 429 });
  }),
);

let app: FastifyInstance;
let user: User;

beforeAll(async () => {
  initDb();
  configure({ clientId: catalogConfig.clientId, clientSecret: catalogConfig.clientSecret, userAgent: catalogConfig.userAgent });
  server.listen({ onUnhandledRequest: 'bypass' });
  app = await buildApp();
  await app.ready();
  user = createUser({ letterboxdId: 'meta-rate-limit-member', letterboxdUsername: 'metaratelimit', refreshToken: 'test-refresh-token' });
});

afterAll(async () => {
  server.close();
  await app.close();
  closeDb();
});

describe('film page when upstream rate-limits us', () => {
  it('answers at once with the Cinemeta page instead of retrying', async () => {
    const started = Date.now();
    const res = await app.inject({ method: 'GET', url: `/stremio/${user.id}/meta/movie/tt7654321.json` });
    const elapsed = Date.now() - started;

    expect(res.statusCode).toBe(200);
    expect(res.json().meta.name).toBe('Rate Limited Film');
    expect(filmCalls).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(1_000);
  }, 20_000);
});
