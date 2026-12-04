import { describe, it, expect, beforeEach, vi } from 'vitest';
import { buildLetterboxdStreams } from '../../../../src/modules/stremio/meta.service.js';
import {
  filmLookupCache,
  userRatingCache,
  imdbToLetterboxdCache,
} from '../../../../src/lib/cache.js';
import type { LetterboxdFilm, AuthenticatedClient } from '../../../../src/modules/letterboxd/letterboxd.client.js';

const { getEntitlementMock } = vi.hoisted(() => ({ getEntitlementMock: vi.fn() }));

vi.mock('../../../../src/modules/billing/billing.service.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/modules/billing/billing.service.js')>();
  return { ...actual, getEntitlement: getEntitlementMock };
});

import { signAction } from '../../../../src/lib/action-sign.js';
import { serverConfig } from '../../../../src/config/index.js';

const IMDB_ID = 'tt1234567';
const USER_ID = 'user-abc';
const LB_FILM_ID = 'lbfilm123';

function seedCaches(): void {
  const film: LetterboxdFilm = {
    type: 'film',
    id: LB_FILM_ID,
    name: 'Test Film',
    releaseYear: 2024,
    links: [{ type: 'letterboxd', id: LB_FILM_ID, url: `https://letterboxd.com/film/${LB_FILM_ID}/` }],
  } as unknown as LetterboxdFilm;

  filmLookupCache.set(IMDB_ID, { letterboxdFilmId: LB_FILM_ID, film });

  userRatingCache.set(`rating:${USER_ID}:${LB_FILM_ID}`, {
    filmId: LB_FILM_ID,
    userRating: 4.0,
    watched: true,
    liked: true,
    inWatchlist: false,
    communityRating: 3.8,
    communityRatings: 12345,
  });
}

// Client never gets called because everything is cached
const fakeClient = {} as AuthenticatedClient;

describe('buildLetterboxdStreams — showRatings gate', () => {
  beforeEach(() => {
    filmLookupCache.clear();
    userRatingCache.clear();
    imdbToLetterboxdCache.clear();
    seedCaches();
  });

  it('omits the rating/info stream when showRatings=false', async () => {
    const streams = await buildLetterboxdStreams(fakeClient, IMDB_ID, USER_ID, true, false);

    // The info stream is the one whose name === 'Letterboxd'
    const infoStream = streams.find(s => s.name === 'Letterboxd');
    expect(infoStream).toBeUndefined();

    // Action streams should still be present (showActions=true)
    expect(streams.length).toBeGreaterThan(0);
    expect(streams.some(s => s.name.includes('Watchlist') || s.name.includes('Watched') || s.name.includes('Like') || s.name.startsWith('★'))).toBe(true);
  });

  it('includes the rating/info stream when showRatings=true', async () => {
    const streams = await buildLetterboxdStreams(fakeClient, IMDB_ID, USER_ID, true, true);

    const infoStream = streams.find(s => s.name === 'Letterboxd');
    expect(infoStream).toBeDefined();
    expect(infoStream?.description).toContain('3.8/5');
  });

  it('defaults showRatings to true when omitted (backwards compatible)', async () => {
    const streams = await buildLetterboxdStreams(fakeClient, IMDB_ID, USER_ID, true);

    expect(streams.find(s => s.name === 'Letterboxd')).toBeDefined();
  });

  it('returns empty array when both showActions=false and showRatings=false', async () => {
    const streams = await buildLetterboxdStreams(fakeClient, IMDB_ID, USER_ID, false, false);

    expect(streams.find(s => s.name === 'Letterboxd')).toBeUndefined();
    expect(streams.length).toBe(0);
  });
});

describe('buildLetterboxdStreams — + Diary stream', () => {
  beforeEach(() => {
    filmLookupCache.clear();
    userRatingCache.clear();
    imdbToLetterboxdCache.clear();
    seedCaches();
    getEntitlementMock.mockReset();
  });

  it('places + Diary right after the Watch stream', async () => {
    const streams = await buildLetterboxdStreams(fakeClient, IMDB_ID, USER_ID, true, true);
    const watchIndex = streams.findIndex((s) => s.name === '✓ Watched' || s.name === '○ Watch');
    const diary = streams[watchIndex + 1]!;

    expect(diary.name).toBe('+ Diary');
    expect(diary.description).toBe('Add to your Letterboxd diary, dated today');
    expect(diary.externalUrl).toBe(
      `${serverConfig.publicUrl}/action/${USER_ID}/diary/${LB_FILM_ID}?imdb=${IMDB_ID}&name=${encodeURIComponent('Test Film')}&tok=${signAction(USER_ID, LB_FILM_ID, 'diary')}`,
    );
    expect(diary.behaviorHints).toEqual(streams[watchIndex]!.behaviorHints);
  });

  it('omits + Diary when actions are hidden', async () => {
    const streams = await buildLetterboxdStreams(fakeClient, IMDB_ID, USER_ID, false, true);
    expect(streams.some((s) => s.name === '+ Diary')).toBe(false);
  });

  it('shows + Diary without checking supporter access', async () => {
    await buildLetterboxdStreams(fakeClient, IMDB_ID, USER_ID, true, true);
    expect(getEntitlementMock).not.toHaveBeenCalled();
  });
});
