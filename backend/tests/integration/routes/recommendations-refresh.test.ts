import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { http, HttpResponse } from 'msw';

vi.mock('../../../src/config/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/config/index.js')>();
  return { ...actual, tmdbConfig: { apiKey: 'test-api-key' } };
});

import { configure } from '@esp4ce/letterboxd-client';
import { mswServer, makeFilm, makeWatchlistFilm } from '../../helpers/msw-server.js';
import { initDb, closeDb } from '../../../src/db/index.js';
import { createUser } from '../../../src/db/repositories/user.repository.js';
import { allCaches, recommendationCache } from '../../../src/lib/cache.js';
import { fetchRecommendationsCatalog } from '../../../src/modules/stremio/catalog/catalog-fetcher.service.js';
import { cacheKeyReco } from '../../../src/modules/stremio/catalog/catalog-cache-keys.js';
import { catalogConfig } from '../../../src/config/index.js';

// A generation costs ~14 to 54 upstream calls. With a 10-entry cache kept 6 hours, 783
// members made 1,496 generations in a day. Recommendations are now kept 48 hours, for
// every member active in that time.

const TMDB = 'https://api.themoviedb.org/3';
const HOUR = 60 * 60 * 1000;
let generations = 0;

beforeAll(() => {
  configure({ clientId: catalogConfig.clientId, clientSecret: catalogConfig.clientSecret, userAgent: catalogConfig.userAgent });
  mswServer.listen({ onUnhandledFrame: 'bypass' });
  initDb();
});

afterAll(() => {
  closeDb();
  mswServer.close();
});

beforeEach(() => {
  for (const { cache } of allCaches) cache.clear();
  generations = 0;
  const seed = makeWatchlistFilm({
    id: 'seed',
    rating: 5,
    links: [
      { type: 'imdb', id: 'tt0000001', url: 'https://imdb.com/title/tt0000001' },
      { type: 'tmdb', id: '1', url: 'https://themoviedb.org/movie/1' },
    ],
  });
  mswServer.use(
    http.all('*/auth/token', () =>
      HttpResponse.json({ access_token: 'test-access-token', token_type: 'Bearer', expires_in: 3600, refresh_token: 'test-refresh-token' }),
    ),
    http.get(/\/films(\?|$)/, () => HttpResponse.json({ items: [seed] })),
    http.get(/\/member\/[^/]+\/watchlist/, () => HttpResponse.json({ items: [] })),
    http.get(/\/me\/watchlist/, () => HttpResponse.json({ items: [] })),
    http.get(`${TMDB}/movie/:id/recommendations`, () => {
      generations++;
      return HttpResponse.json({ results: [{ id: 200, title: 'Recommended Film', release_date: '2020-01-01', poster_path: '/p.jpg' }] });
    }),
    http.get(`${TMDB}/movie/:id/external_ids`, () => HttpResponse.json({ imdb_id: 'tt1234567' })),
    http.get(/\/film\/external:imdb:tt1234567$/, () =>
      HttpResponse.json(makeFilm({ id: 'lbfilm', links: [{ type: 'imdb', id: 'tt1234567', url: 'https://imdb.com/title/tt1234567' }] })),
    ),
    http.get(/\/film\/lbfilm\/statistics$/, () => HttpResponse.json({ film: { id: 'lbfilm' }, counts: { ratings: 80 }, rating: 3.8 })),
  );
});

describe('recommendations refresh', () => {
  it('serves recommendations calculated a day ago without recalculating them', async () => {
    const user = createUser({ letterboxdId: 'reco-day', letterboxdUsername: 'recoday', refreshToken: 'r-reco-day' });
    await fetchRecommendationsCatalog(user);
    const key = cacheKeyReco(user.id, undefined);
    recommendationCache.set(key, recommendationCache.get(key)!, { start: performance.now() - 24 * HOUR });

    const { metas } = await fetchRecommendationsCatalog(user);

    expect(metas.map((m) => m.id)).toEqual(['tt1234567']);
    expect(generations).toBe(1);
  });

  it('keeps the recommendations of many members, not just the last ten', async () => {
    const users = Array.from({ length: 12 }, (_, i) =>
      createUser({ letterboxdId: `reco-many-${i}`, letterboxdUsername: `recomany${i}`, refreshToken: `r-reco-many-${i}` }),
    );
    // At most 9 token calls a minute: members arrive 7 s apart, as they would in prod.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      for (const user of users) {
        vi.setSystemTime(Date.now() + 7_000);
        await fetchRecommendationsCatalog(user);
      }
      await fetchRecommendationsCatalog(users[0]!);
    } finally {
      vi.useRealTimers();
    }

    expect(generations).toBe(12);
  }, 60_000);
});
