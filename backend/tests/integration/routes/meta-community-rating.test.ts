import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { http, HttpResponse } from 'msw';

vi.mock('../../../src/config/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/config/index.js')>();
  return { ...actual, tmdbConfig: { apiKey: 'test-api-key' } };
});

import { configure } from '@esp4ce/letterboxd-client';
import { mswServer, makeFilm, makeWatchlistFilm } from '../../helpers/msw-server.js';
import { buildApp } from '../../../src/app.js';
import { initDb, closeDb } from '../../../src/db/index.js';
import { createUser, type User } from '../../../src/db/repositories/user.repository.js';
import { allCaches, communityRatingCache } from '../../../src/lib/cache.js';
import { fetchRecommendationsCatalog } from '../../../src/modules/stremio/catalog/catalog-fetcher.service.js';
import { catalogConfig } from '../../../src/config/index.js';

// Account film pages and recommendations only show the community rating. A film page
// must not ask for the member's relationship to the film, and both share one statistics
// call per film.

const TMDB = 'https://api.themoviedb.org/3';
const calls = { statistics: 0, relationship: 0 };
const grants: string[] = [];

let app: FastifyInstance;
let user: User;

beforeAll(async () => {
  configure({ clientId: catalogConfig.clientId, clientSecret: catalogConfig.clientSecret, userAgent: catalogConfig.userAgent });
  mswServer.listen({ onUnhandledFrame: 'bypass' });
  initDb();
  app = await buildApp();
  await app.ready();
  user = createUser({ letterboxdId: 'meta-community-member', letterboxdUsername: 'metacommunity', refreshToken: 'test-refresh-token' });
});

afterAll(async () => {
  await app.close();
  closeDb();
  mswServer.close();
});

beforeEach(() => {
  for (const { cache } of allCaches) cache.clear();
  calls.statistics = 0;
  calls.relationship = 0;
  grants.length = 0;
  mswServer.use(
    http.all('*/auth/token', async ({ request }) => {
      grants.push(new URLSearchParams(await request.text()).get('grant_type') ?? '');
      return HttpResponse.json({ access_token: 'test-access-token', token_type: 'Bearer', expires_in: 3600, refresh_token: 'test-refresh-token' });
    }),
    http.get('https://v3-cinemeta.strem.io/meta/movie/:id', ({ params }) => {
      const id = String(params['id']).replace(/\.json$/, '');
      return HttpResponse.json({ meta: { id, type: 'movie', name: 'Rated Film', poster: 'https://img.example.com/p.jpg' } });
    }),
    http.get(/\/film\/external:imdb:tt1234567$/, () =>
      HttpResponse.json(makeFilm({ id: 'lbfilm', links: [{ type: 'imdb', id: 'tt1234567', url: 'https://imdb.com/title/tt1234567' }] })),
    ),
    http.get(/\/log-entries\?/, () => HttpResponse.json({ items: [] })),
    http.get(/\/film\/lbfilm\/me$/, () => {
      calls.relationship++;
      return HttpResponse.json({ watched: false, liked: false, inWatchlist: false });
    }),
    http.get(/\/film\/lbfilm\/statistics$/, () => {
      calls.statistics++;
      return HttpResponse.json({ film: { id: 'lbfilm' }, counts: { ratings: 80 }, rating: 3.8 });
    }),
  );
});

describe('account film page community rating', () => {
  it('fetches statistics once for two pages of the same film, and never the relationship', async () => {
    const first = await app.inject({ method: 'GET', url: `/stremio/${user.id}/meta/movie/tt1234567.json` });
    const second = await app.inject({ method: 'GET', url: `/stremio/${user.id}/meta/movie/tt1234567.json` });

    expect(first.statusCode).toBe(200);
    expect(first.json().meta.poster).toContain('rating=3.8');
    expect(second.json().meta.poster).toContain('rating=3.8');
    expect(calls.statistics).toBe(1);
    expect(calls.relationship).toBe(0);
  });

  // Prod, 6 Dec: a quarter of member token refreshes came from film pages, whose film,
  // rating and reviews are the same for every member (checked against a real account).
  it('asks no member token: what it shows is public, and comes with the app token', async () => {
    const page = await app.inject({ method: 'GET', url: `/stremio/${user.id}/meta/movie/tt1234567.json` });

    expect(page.json().meta.poster).toContain('rating=3.8');
    expect(grants).not.toContain('refresh_token');
  });
});

describe('recommendations community rating', () => {
  it('reuses a cached community rating instead of fetching statistics again', async () => {
    const seed = makeWatchlistFilm({
      id: 'seed',
      rating: 5,
      links: [
        { type: 'imdb', id: 'tt0000001', url: 'https://imdb.com/title/tt0000001' },
        { type: 'tmdb', id: '1', url: 'https://themoviedb.org/movie/1' },
      ],
    });
    mswServer.use(
      http.get(/\/films(\?|$)/, () => HttpResponse.json({ items: [seed] })),
      http.get(/\/member\/[^/]+\/watchlist/, () => HttpResponse.json({ items: [] })),
      http.get(/\/me\/watchlist/, () => HttpResponse.json({ items: [] })),
      http.get(`${TMDB}/movie/:id/recommendations`, () =>
        HttpResponse.json({ results: [{ id: 200, title: 'Recommended Film', release_date: '2020-01-01', poster_path: '/p.jpg' }] }),
      ),
      http.get(`${TMDB}/movie/:id/external_ids`, () => HttpResponse.json({ imdb_id: 'tt1234567' })),
    );
    communityRatingCache.set('lbfilm', { communityRating: 4.2, communityRatings: 900 });

    const { metas } = await fetchRecommendationsCatalog(user);

    expect(metas.map((m) => m.id)).toEqual(['tt1234567']);
    expect(metas[0]!.poster).toContain('rating=4.2');
    expect(calls.statistics).toBe(0);
  });
});
