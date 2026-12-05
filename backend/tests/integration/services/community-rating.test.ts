import { describe, it, expect, beforeEach } from 'vitest';
import { getCommunityRating, getFilmRatingData } from '../../../src/modules/stremio/meta.service.js';
import { communityRatingCache } from '../../../src/lib/cache.js';

// A film's community rating is the same for every member and moves slowly: it is fetched
// once a day per film, not once per film page or per recommendation.

function makeClient() {
  const calls = { statistics: 0, relationship: 0 };
  const client = {
    async getFilmStatistics(id: string) {
      calls.statistics++;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { film: { id }, counts: { ratings: 80 }, rating: 3.8 };
    },
    async getFilmRelationship() {
      calls.relationship++;
      return { watched: false, liked: false, inWatchlist: false };
    },
  };
  return { client: client as never, calls };
}

beforeEach(() => communityRatingCache.clear());

describe('getCommunityRating', () => {
  it('asks upstream once per film, for simultaneous and later requests alike', async () => {
    const { client, calls } = makeClient();

    const [a, b] = await Promise.all([getCommunityRating(client, 'film-1'), getCommunityRating(client, 'film-1')]);
    const c = await getCommunityRating(client, 'film-1');

    expect(a).toEqual({ communityRating: 3.8, communityRatings: 80 });
    expect(b).toEqual(a);
    expect(c).toEqual(a);
    expect(calls.statistics).toBe(1);
    expect(calls.relationship).toBe(0);
  });

  it('reuses the statistics a member rating lookup already fetched', async () => {
    const { client, calls } = makeClient();

    await getFilmRatingData(client, 'film-2', { userId: 'member-1' });
    const rating = await getCommunityRating(client, 'film-2');

    expect(rating).toEqual({ communityRating: 3.8, communityRatings: 80 });
    expect(calls.statistics).toBe(1);
  });
});
