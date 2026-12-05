import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { WatchlistFilm, LogEntry, ListEntry, ActivityItem, LetterboxdFilm } from '../../../../src/modules/letterboxd/letterboxd.client.js';
import {
  getImdbId,
  getTmdbId,
  getPosterUrl,
  buildPosterUrl,
  transformToStremioMeta,
  transformWatchlistToMetas,
  transformLogEntryToMeta,
  transformLogEntriesToMetas,
  transformActivityToMetas,
  transformSearchResultsToMetas,
  applyAdultPosterFixes,
  transformListEntryToMeta,
  enrichMetasWithCinemeta,
} from '../../../../src/modules/stremio/catalog.service.js';

// ---------------------------------------------------------------------------
// Mock tmdb-client and config so unit tests don't make real HTTP calls
// ---------------------------------------------------------------------------

vi.mock('../../../../src/lib/tmdb-client.js', () => ({
  getTmdbExternalIds: vi.fn().mockResolvedValue({ imdb_id: null }),
  getTmdbMovieDetails: vi.fn().mockResolvedValue({ adult: false, poster_path: null }),
}));

vi.mock('../../../../src/modules/stremio/meta.service.js', () => ({
  getFullFilmInfoFromCinemeta: vi.fn().mockResolvedValue(null),
}));

vi.mock('../../../../src/config/index.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../../src/config/index.js')>();
  return {
    ...original,
    tmdbConfig: { apiKey: 'test-api-key' },
  };
});

import { getTmdbExternalIds, getTmdbMovieDetails } from '../../../../src/lib/tmdb-client.js';
import { getFullFilmInfoFromCinemeta } from '../../../../src/modules/stremio/meta.service.js';
const mockGetFullFilmInfoFromCinemeta = vi.mocked(getFullFilmInfoFromCinemeta);
const mockGetTmdbExternalIds = vi.mocked(getTmdbExternalIds);
const mockGetTmdbMovieDetails = vi.mocked(getTmdbMovieDetails);

// ---------------------------------------------------------------------------
// Factory helpers
// ---------------------------------------------------------------------------

function makeFilm(overrides: Partial<WatchlistFilm> = {}): WatchlistFilm {
  return {
    type: 'film',
    id: 'abc123',
    name: 'Test Film',
    releaseYear: 2023,
    poster: {
      sizes: [
        { width: 150, height: 225, url: 'https://img.example.com/150.jpg' },
        { width: 300, height: 450, url: 'https://img.example.com/300.jpg' },
        { width: 600, height: 900, url: 'https://img.example.com/600.jpg' },
      ],
    },
    directors: [{ id: 'd1', name: 'Jane Director' }],
    genres: [{ id: 'g1', name: 'Drama' }],
    links: [
      { type: 'imdb', id: 'tt1234567', url: 'https://imdb.com/title/tt1234567' },
      { type: 'tmdb', id: '99999', url: 'https://tmdb.org/movie/99999' },
    ],
    rating: 4.0,
    runTime: 120,
    ...overrides,
  };
}

function makeLogEntry(overrides: Partial<LogEntry> = {}): LogEntry {
  const film = makeFilm();
  return {
    id: 'entry1',
    diaryDetails: { diaryDate: '2024-01-15' },
    rating: 4.0,
    like: true,
    review: undefined,
    film: {
      type: film.type,
      id: film.id,
      name: film.name,
      releaseYear: film.releaseYear,
      poster: film.poster,
      directors: film.directors,
      genres: film.genres,
      links: film.links,
    },
    owner: { id: 'owner1', username: 'testuser', displayName: 'Test User' },
    ...overrides,
  };
}

function makeActivityItem(overrides: Partial<ActivityItem> = {}): ActivityItem {
  return {
    type: 'FilmRatingActivity',
    member: { id: 'member1', username: 'friend1', displayName: 'Friend One' },
    whenCreated: '2024-01-15T12:00:00Z',
    film: makeFilm(),
    rating: 3.5,
    ...overrides,
  };
}

function makeLetterboxdFilm(overrides: Partial<LetterboxdFilm> = {}): LetterboxdFilm {
  return {
    id: 'lbx1',
    name: 'Search Film',
    releaseYear: 2022,
    poster: {
      sizes: [
        { width: 300, height: 450, url: 'https://img.example.com/300.jpg' },
      ],
    },
    links: [{ type: 'imdb', id: 'tt9999999', url: 'https://imdb.com/title/tt9999999' }],
    genres: [{ id: 'g1', name: 'Thriller' }],
    contributions: [
      { type: 'Director', contributors: [{ id: 'd1', name: 'A Director' }] },
    ],
    runTime: 95,
    description: 'A thrilling film.',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();
  mockGetTmdbExternalIds.mockResolvedValue({ imdb_id: null });
  mockGetTmdbMovieDetails.mockResolvedValue({ adult: false, poster_path: null });
});

describe('getImdbId', () => {
  it('returns IMDb ID when imdb link exists', () => {
    expect(getImdbId(makeFilm())).toBe('tt1234567');
  });

  it('returns null when no imdb link', () => {
    expect(getImdbId(makeFilm({ links: [{ type: 'tmdb', id: '123', url: '' }] }))).toBeNull();
  });

  it('returns null when links is undefined', () => {
    expect(getImdbId(makeFilm({ links: undefined }))).toBeNull();
  });
});

describe('getTmdbId', () => {
  it('returns number when tmdb link exists', () => {
    expect(getTmdbId(makeFilm())).toBe(99999);
  });

  it('returns null when no tmdb link', () => {
    expect(getTmdbId(makeFilm({ links: [{ type: 'imdb', id: 'tt1', url: '' }] }))).toBeNull();
  });

  it('returns null for non-numeric tmdb ID', () => {
    expect(getTmdbId(makeFilm({ links: [{ type: 'tmdb', id: 'abc', url: '' }] }))).toBeNull();
  });
});

describe('getPosterUrl', () => {
  it('prefers 300px width', () => {
    expect(getPosterUrl(makeFilm())).toBe('https://img.example.com/300.jpg');
  });

  it('falls back to last size when no 300px', () => {
    const film = makeFilm({
      poster: {
        sizes: [
          { width: 150, height: 225, url: 'https://img.example.com/150.jpg' },
          { width: 600, height: 900, url: 'https://img.example.com/600.jpg' },
        ],
      },
    });
    expect(getPosterUrl(film)).toBe('https://img.example.com/600.jpg');
  });

  it('returns undefined when no poster', () => {
    expect(getPosterUrl(makeFilm({ poster: undefined }))).toBeUndefined();
  });

  it('returns undefined when poster sizes is empty', () => {
    expect(getPosterUrl(makeFilm({ poster: { sizes: [] } }))).toBeUndefined();
  });
});

describe('buildPosterUrl', () => {
  it('returns proxy URL with encoded poster and rating', () => {
    const url = buildPosterUrl('https://img.example.com/300.jpg', 4.5);
    expect(url).toBe(
      'http://localhost:3001/poster?url=https%3A%2F%2Fimg.example.com%2F300.jpg&rating=4.5',
    );
  });

  it('returns original poster when no rating', () => {
    expect(buildPosterUrl('https://img.example.com/300.jpg')).toBe('https://img.example.com/300.jpg');
  });

  it('returns original poster when rating is 0', () => {
    expect(buildPosterUrl('https://img.example.com/300.jpg', 0)).toBe('https://img.example.com/300.jpg');
  });

  it('returns undefined when no poster', () => {
    expect(buildPosterUrl(undefined, 4.0)).toBeUndefined();
  });
});

describe('transformToStremioMeta', () => {
  it('returns correct StremioMeta with all fields', async () => {
    const meta = await transformToStremioMeta(makeFilm());
    expect(meta).toEqual({
      id: 'tt1234567',
      type: 'movie',
      name: 'Test Film',
      poster: 'http://localhost:3001/poster?url=https%3A%2F%2Fimg.example.com%2F300.jpg&rating=4.0',
      year: 2023,
      genres: ['Drama'],
      director: ['Jane Director'],
      runtime: '120 min',
    });
  });

  it('returns null when film has no IMDb ID and TMDB fallback also fails', async () => {
    mockGetTmdbExternalIds.mockResolvedValueOnce({ imdb_id: null });
    expect(await transformToStremioMeta(makeFilm({ links: [{ type: 'tmdb', id: '99999', url: '' }] }))).toBeNull();
  });

  it('returns null when film has no IMDb ID and no TMDB ID either', async () => {
    expect(await transformToStremioMeta(makeFilm({ links: [] }))).toBeNull();
  });

  it('uses TMDB fallback to resolve IMDb ID when direct link is missing', async () => {
    mockGetTmdbExternalIds.mockResolvedValueOnce({ imdb_id: 'tt9876543' });
    const film = makeFilm({ links: [{ type: 'tmdb', id: '99999', url: '' }] });
    const meta = await transformToStremioMeta(film);
    expect(meta).not.toBeNull();
    expect(meta!.id).toBe('tt9876543');
    expect(meta!.name).toBe('Test Film');
    expect(mockGetTmdbExternalIds).toHaveBeenCalledWith(99999, expect.any(String));
  });

  it('uses plain poster when showRatings is false', async () => {
    const meta = await transformToStremioMeta(makeFilm(), false);
    expect(meta?.poster).toBe('https://img.example.com/300.jpg');
  });

  it('uses plain poster when film has no rating', async () => {
    const meta = await transformToStremioMeta(makeFilm({ rating: undefined }));
    expect(meta?.poster).toBe('https://img.example.com/300.jpg');
  });
});

describe('transformWatchlistToMetas', () => {
  it('transforms array and filters films without IMDb ID', async () => {
    const films = [makeFilm(), makeFilm({ links: [], id: 'noImdb', name: 'No IMDB' })];
    const metas = await transformWatchlistToMetas(films);
    expect(metas).toHaveLength(1);
    expect(metas[0]!.id).toBe('tt1234567');
  });

  it('returns empty array for empty input', async () => {
    expect(await transformWatchlistToMetas([])).toEqual([]);
  });
});

describe('transformLogEntryToMeta', () => {
  it('builds description with liked, rating and date', async () => {
    const meta = await transformLogEntryToMeta(makeLogEntry());
    expect(meta).not.toBeNull();
    expect(meta!.description).toContain('Liked');
    expect(meta!.description).toContain('★★★★');
    expect(meta!.description).toContain('15 Jan 2024');
  });

  it('shows the diary date from diaryDetails', async () => {
    const meta = await transformLogEntryToMeta(makeLogEntry({ diaryDetails: { diaryDate: '2026-12-04' } }));
    expect(meta!.description).toContain('4 Dec 2026');
  });

  it('returns null when film has no IMDb ID', async () => {
    const entry = makeLogEntry({ film: { type: 'film', id: 'x', name: 'X', links: [] } });
    expect(await transformLogEntryToMeta(entry)).toBeNull();
  });

  it('includes review excerpt truncated at 100 chars', async () => {
    const longReview = 'A'.repeat(150);
    const entry = makeLogEntry({ review: { lbml: longReview } });
    const meta = await transformLogEntryToMeta(entry);
    expect(meta!.description).toContain('…');
    // 100 chars + opening quote + ellipsis
    const reviewLine = meta!.description!.split('\n').pop()!;
    // The quoted excerpt should be 100 chars of content + quote marks + ellipsis
    expect(reviewLine.length).toBeLessThanOrEqual(104); // "  + 100 + … + "
  });

  it('includes short review without truncation', async () => {
    const entry = makeLogEntry({ review: { lbml: 'Great film!' } });
    const meta = await transformLogEntryToMeta(entry);
    expect(meta!.description).toContain('"Great film!"');
  });

  it('omits description parts when fields are missing', async () => {
    const entry = makeLogEntry({ like: false, rating: undefined, diaryDetails: undefined, review: undefined });
    const meta = await transformLogEntryToMeta(entry);
    expect(meta!.description).toBeUndefined();
  });
});

describe('transformLogEntriesToMetas', () => {
  it('deduplicates by IMDb ID', async () => {
    const entries = [makeLogEntry({ id: 'e1' }), makeLogEntry({ id: 'e2' })];
    const metas = await transformLogEntriesToMetas(entries);
    expect(metas).toHaveLength(1);
  });

  it('keeps first occurrence on duplicate', async () => {
    const entries = [
      makeLogEntry({ id: 'e1', rating: 5.0 }),
      makeLogEntry({ id: 'e2', rating: 1.0 }),
    ];
    const metas = await transformLogEntriesToMetas(entries);
    expect(metas[0]!.description).toContain('★★★★★');
  });
});

describe('transformActivityToMetas', () => {
  it('excludes own activity', async () => {
    const items = [makeActivityItem({ member: { id: 'me', username: 'me' } })];
    const metas = await transformActivityToMetas(items, 'me');
    expect(metas).toHaveLength(0);
  });

  it('deduplicates by IMDb ID', async () => {
    const items = [
      makeActivityItem({ member: { id: 'm1', username: 'a' } }),
      makeActivityItem({ member: { id: 'm2', username: 'b' } }),
    ];
    const metas = await transformActivityToMetas(items, 'me');
    expect(metas).toHaveLength(1);
  });

  it('builds description for FilmRatingActivity', async () => {
    const items = [makeActivityItem({ type: 'FilmRatingActivity', rating: 3.5 })];
    const metas = await transformActivityToMetas(items, 'me');
    expect(metas[0]!.description).toBe('Rated ★★★½ by Friend One');
  });

  it('builds description for WatchlistActivity', async () => {
    const items = [makeActivityItem({ type: 'WatchlistActivity' })];
    const metas = await transformActivityToMetas(items, 'me');
    expect(metas[0]!.description).toBe('Added to watchlist by Friend One');
  });

  it('builds description for DiaryEntryActivity', async () => {
    const items = [
      makeActivityItem({
        type: 'DiaryEntryActivity',
        film: undefined,
        diaryEntry: {
          like: true,
          rating: 4.0,
          diaryDetails: { diaryDate: '2024-03-10' },
          film: makeFilm(),
        },
      }),
    ];
    const metas = await transformActivityToMetas(items, 'me');
    expect(metas[0]!.description).toContain('Liked');
    expect(metas[0]!.description).toContain('Rated ★★★★');
    expect(metas[0]!.description).toContain('by Friend One');
    expect(metas[0]!.description).toContain('on 2024-03-10');
  });

  it('builds fallback description for unknown activity type', async () => {
    const items = [makeActivityItem({ type: 'UnknownActivity' })];
    const metas = await transformActivityToMetas(items, 'me');
    expect(metas[0]!.description).toBe('Activity by Friend One');
  });

  it('skips items without a film', async () => {
    const items = [makeActivityItem({ film: undefined, diaryEntry: undefined })];
    const metas = await transformActivityToMetas(items, 'me');
    expect(metas).toHaveLength(0);
  });

  describe('friend badge on the poster (#159)', () => {
    const posterBy = (poster: string | undefined) =>
      new URL(poster!).searchParams.get('by');

    it('names the friend and their rating on a rating activity', async () => {
      const metas = await transformActivityToMetas(
        [makeActivityItem({ type: 'FilmRatingActivity', rating: 3.5 })],
        'me',
      );
      expect(posterBy(metas[0]!.poster)).toBe('Friend One · ★★★½');
    });

    it('names only the friend on a watchlist activity', async () => {
      const metas = await transformActivityToMetas(
        [makeActivityItem({ type: 'WatchlistActivity' })],
        'me',
      );
      expect(posterBy(metas[0]!.poster)).toBe('Friend One');
    });

    it('adds a heart for a liked diary entry', async () => {
      const metas = await transformActivityToMetas(
        [
          makeActivityItem({
            type: 'DiaryEntryActivity',
            film: undefined,
            diaryEntry: { like: true, rating: 4.0, diaryDetails: {}, film: makeFilm() },
          }),
        ],
        'me',
      );
      expect(posterBy(metas[0]!.poster)).toBe('Friend One · ★★★★ ♥');
    });

    it('still badges the friend when community ratings are turned off', async () => {
      const metas = await transformActivityToMetas(
        [makeActivityItem({ type: 'WatchlistActivity' })],
        'me',
        false,
      );
      const url = new URL(metas[0]!.poster!);
      expect(url.pathname).toBe('/poster');
      expect(url.searchParams.get('by')).toBe('Friend One');
      expect(url.searchParams.has('rating')).toBe(false);
    });

    it('keeps the rating visible when the friend name is long', async () => {
      const metas = await transformActivityToMetas(
        [
          makeActivityItem({
            type: 'FilmRatingActivity',
            rating: 3.5,
            member: { id: 'm9', username: 'x', displayName: 'Alexandrina Montgomery-Smith' },
          }),
        ],
        'me',
      );
      expect(posterBy(metas[0]!.poster)!.endsWith(' · ★★★½')).toBe(true);
    });
  });
});

describe('transformSearchResultsToMetas', () => {
  it('transforms films with contributions', () => {
    const metas = transformSearchResultsToMetas([makeLetterboxdFilm()]);
    expect(metas).toHaveLength(1);
    expect(metas[0]).toEqual({
      id: 'tt9999999',
      type: 'movie',
      name: 'Search Film',
      poster: 'https://img.example.com/300.jpg',
      year: 2022,
      genres: ['Thriller'],
      director: ['A Director'],
      runtime: '95 min',
      description: 'A thrilling film.',
    });
  });

  it('skips films without IMDb ID', () => {
    const metas = transformSearchResultsToMetas([makeLetterboxdFilm({ links: [] })]);
    expect(metas).toHaveLength(0);
  });

  it('handles films without contributions', () => {
    const metas = transformSearchResultsToMetas([makeLetterboxdFilm({ contributions: undefined })]);
    expect(metas[0]!.director).toBeUndefined();
  });
});

describe('applyAdultPosterFixes', () => {
  it('replaces poster with TMDB image for adult films', async () => {
    mockGetTmdbMovieDetails.mockResolvedValueOnce({ adult: true, poster_path: '/adult-poster.jpg' });

    const film = makeFilm();
    const metas = transformSearchResultsToMetas([film as unknown as import('../../../../src/modules/letterboxd/letterboxd.client.js').LetterboxdFilm]);
    // Manually create a meta that matches the film
    const meta = {
      id: 'tt1234567',
      type: 'movie' as const,
      name: 'Test Film',
      poster: 'https://img.example.com/300.jpg',
    };
    const metaList = [meta];

    await applyAdultPosterFixes([film], metaList, false);

    expect(meta.poster).toBe('https://image.tmdb.org/t/p/w500/adult-poster.jpg');
    expect(mockGetTmdbMovieDetails).toHaveBeenCalledWith(99999, 'test-api-key');
  });

  it('keeps Letterboxd poster for non-adult films', async () => {
    // Use a different TMDB ID to avoid cache hit from previous test
    mockGetTmdbMovieDetails.mockResolvedValueOnce({ adult: false, poster_path: '/normal-poster.jpg' });

    const film = makeFilm({ links: [
      { type: 'imdb', id: 'tt1234567', url: '' },
      { type: 'tmdb', id: '11111', url: '' },
    ] });
    const meta = {
      id: 'tt1234567',
      type: 'movie' as const,
      name: 'Test Film',
      poster: 'https://img.example.com/300.jpg',
    };

    await applyAdultPosterFixes([film], [meta], false);

    expect(meta.poster).toBe('https://img.example.com/300.jpg');
  });

  it('wraps adult TMDB poster with rating badge when showRatings is true', async () => {
    mockGetTmdbMovieDetails.mockResolvedValueOnce({ adult: true, poster_path: '/adult-poster.jpg' });

    const film = makeFilm({ rating: 4.0 });
    const meta = {
      id: 'tt1234567',
      type: 'movie' as const,
      name: 'Test Film',
      poster: 'https://img.example.com/300.jpg',
    };

    await applyAdultPosterFixes([film], [meta], true);

    expect(meta.poster).toBe(
      'http://localhost:3001/poster?url=https%3A%2F%2Fimage.tmdb.org%2Ft%2Fp%2Fw500%2Fadult-poster.jpg&rating=4.0',
    );
  });

  it('skips films without TMDB ID', async () => {
    // Film with only an imdb link, no tmdb link
    const film = makeFilm({ links: [{ type: 'imdb', id: 'tt5555555', url: '' }] });
    const meta = {
      id: 'tt5555555',
      type: 'movie' as const,
      name: 'Test Film',
      poster: 'https://img.example.com/300.jpg',
    };

    await applyAdultPosterFixes([film], [meta], false);

    expect(mockGetTmdbMovieDetails).not.toHaveBeenCalled();
    expect(meta.poster).toBe('https://img.example.com/300.jpg');
  });

  it('skips films not present in metas (no imdb match)', async () => {
    mockGetTmdbMovieDetails.mockResolvedValueOnce({ adult: true, poster_path: '/adult.jpg' });

    const film = makeFilm(); // imdb: tt1234567
    const meta = {
      id: 'tt9999999', // different ID — no match
      type: 'movie' as const,
      name: 'Other Film',
      poster: 'https://img.example.com/other.jpg',
    };

    await applyAdultPosterFixes([film], [meta], false);

    expect(meta.poster).toBe('https://img.example.com/other.jpg');
  });
});

// ---------------------------------------------------------------------------
// #165 — TV miniseries listed as films on Letterboxd carry a TMDB *TV* link.
// TMDB TV and movie IDs are separate namespaces: /movie/61617 is an adult film,
// /tv/61617 is Over the Garden Wall. Links below are the real upstream payload.
// ---------------------------------------------------------------------------

const OVER_THE_GARDEN_WALL_LINKS = [
  { type: 'letterboxd', id: 'eqFw', url: 'https://letterboxd.com/film/over-the-garden-wall-2014/' },
  { type: 'imdb', id: 'tt3718778', url: 'https://www.imdb.com/title/tt3718778/' },
  { type: 'tmdb', id: '61617', url: 'https://www.themoviedb.org/tv/61617' },
];

describe('TV miniseries with a TMDB TV link (#165)', () => {
  it('getTmdbId ignores a TMDB TV link', () => {
    expect(getTmdbId(makeFilm({ links: OVER_THE_GARDEN_WALL_LINKS }))).toBeNull();
  });

  it('getTmdbId keeps a TMDB movie link', () => {
    expect(getTmdbId(makeFilm({ links: [{ type: 'tmdb', id: '42', url: 'https://www.themoviedb.org/movie/42' }] }))).toBe(42);
  });

  it('applyAdultPosterFixes never looks up the colliding TMDB movie', async () => {
    mockGetTmdbMovieDetails.mockResolvedValueOnce({ adult: true, poster_path: '/colliding-adult.jpg' });
    const film = makeFilm({ links: OVER_THE_GARDEN_WALL_LINKS });
    const meta = { id: 'tt3718778', type: 'series' as const, name: 'Over the Garden Wall', poster: 'https://img.example.com/300.jpg' };

    await applyAdultPosterFixes([film], [meta], false);

    expect(mockGetTmdbMovieDetails).not.toHaveBeenCalled();
    expect(meta.poster).toBe('https://img.example.com/300.jpg');
  });

  it('builds a series meta so clients open the series detail page', async () => {
    const meta = await transformToStremioMeta(makeFilm({ links: OVER_THE_GARDEN_WALL_LINKS }), false);
    expect(meta).toMatchObject({ id: 'tt3718778', type: 'series' });
  });

  it('keeps regular films as movies', async () => {
    const meta = await transformToStremioMeta(makeFilm(), false);
    expect(meta?.type).toBe('movie');
  });

  it('marks diary, list, activity and search metas as series too', async () => {
    const tvFilm = makeFilm({ links: OVER_THE_GARDEN_WALL_LINKS });
    const logMeta = await transformLogEntryToMeta(makeLogEntry({ film: { ...makeLogEntry().film, links: OVER_THE_GARDEN_WALL_LINKS } }), false);
    const listMeta = await transformListEntryToMeta({ film: tvFilm } as unknown as ListEntry, false);
    const [activityMeta] = await transformActivityToMetas([makeActivityItem({ film: tvFilm })], 'me', false);
    const [searchMeta] = transformSearchResultsToMetas([makeLetterboxdFilm({ links: OVER_THE_GARDEN_WALL_LINKS })]);

    expect([logMeta?.type, listMeta?.type, activityMeta?.type, searchMeta?.type]).toEqual(['series', 'series', 'series', 'series']);
  });

  it('does not enrich a series with Cinemeta movie data (wrong title)', async () => {
    const meta = { id: 'tt3718778', type: 'series' as const, name: 'Over the Garden Wall', _rankSuffix: '#3' };

    await enrichMetasWithCinemeta([meta]);

    expect(mockGetFullFilmInfoFromCinemeta).not.toHaveBeenCalled();
    expect(meta).toMatchObject({ description: '#3' });
    expect(meta).not.toHaveProperty('_rankSuffix');
  });
});
