/**
 * The Letterboxd average rating drawn on the posters of a Supporter's catalogs served through
 * Unseen (esp4ce/unseen-core#18). The relay points those posters here; the rating comes from a
 * cache shared by every member and keyed by film, never by member.
 *
 * A rating once read is kept in the database, so a restart loses none, and read again in the
 * background once due: sooner while it can still move (ratingRefreshIntervalMs). Only a film still
 * shown is read again. The rating kept is drawn meanwhile: a poster never goes without it.
 *
 * Asking never waits: an unknown rating is answered as pending and queued for a background read,
 * one film at a time, spaced out, at the lowest priority of the shared upstream limiter (an
 * optional call: it waits behind every member request and gives up at once on a 429). A film is
 * read once while queued, the queue is bounded (a film past it is dropped and asked again on a
 * later poster), and a failed read is never retried before its cooldown.
 */
import { communityRatingCache, filmNotOnLetterboxdCache } from '../../lib/cache.js';
import { findFilmRating, saveFilmRating } from '../../db/repositories/film-rating.repository.js';
import { knownLetterboxdId } from '../../lib/film-id-map.js';
import { appClient } from '../../lib/app-client.js';
import { optionalUpstream } from '../../lib/retry.js';
import { createChildLogger } from '../../lib/logger.js';
import { findFilmByImdb, getCommunityRating } from '../stremio/meta.service.js';

const logger = createChildLogger('unseen-poster-ratings');

export type PosterRating = { state: 'known'; rating: number } | { state: 'none' } | { state: 'pending' };

export interface PosterRatingsOptions {
  /** The film's rating as cached, never upstream: a number, null when it has none, undefined when unknown. */
  cachedRating(imdbId: string): number | null | undefined;
  /** Reads the film's rating upstream and caches it: null when it has none. Throws when the read failed. */
  fetchRating(imdbId: string): Promise<number | null>;
  /** Whether the rating kept for the film is due to be read again; never, by default. */
  isDue?(imdbId: string): boolean;
  /** Least time between the starts of two reads. */
  minGapMs?: number;
  /** Most films waiting to be read; past it a film is dropped, and asked again on a later poster. */
  maxQueued?: number;
  /** After a failed read, how long before that film is read again. */
  failureCooldownMs?: number;
  /** After a failed read, how long before any read starts: upstream is likely busy. */
  backoffMs?: number;
  /** Most failed films remembered; the oldest is dropped first. */
  maxFailures?: number;
  onFetchFailed?: (error: unknown) => void;
}

export function createPosterRatings({
  cachedRating,
  fetchRating,
  isDue = () => false,
  minGapMs = 10_000,
  maxQueued = 500,
  failureCooldownMs = 30 * 60 * 1000,
  backoffMs = 60 * 1000,
  maxFailures = 5_000,
  onFetchFailed,
}: PosterRatingsOptions) {
  const queued = new Set<string>();
  let reading: string | null = null;
  let running: Promise<void> | null = null;
  let timer: NodeJS.Timeout | null = null;
  /** When the next read may start: spaced by minGapMs, pushed back by backoffMs after a failure. */
  let nextStartAt = 0;
  const failedUntil = new Map<string, number>();

  async function read(imdbId: string): Promise<void> {
    try {
      await fetchRating(imdbId);
      failedUntil.delete(imdbId);
    } catch (error) {
      failedUntil.delete(imdbId);
      failedUntil.set(imdbId, Date.now() + failureCooldownMs);
      if (failedUntil.size > maxFailures) failedUntil.delete(failedUntil.keys().next().value as string);
      nextStartAt = Math.max(nextStartAt, Date.now() + backoffMs);
      onFetchFailed?.(error);
    }
  }

  function pump(): void {
    if (reading !== null || timer !== null || queued.size === 0) return;
    const wait = nextStartAt - Date.now();
    if (wait > 0) {
      timer = setTimeout(() => {
        timer = null;
        pump();
      }, wait);
      timer.unref();
      return;
    }
    const imdbId = queued.values().next().value as string;
    queued.delete(imdbId);
    reading = imdbId;
    nextStartAt = Date.now() + minGapMs;
    running = read(imdbId).finally(() => {
      reading = null;
      running = null;
      pump();
    });
  }

  function enqueue(imdbId: string): void {
    if (reading === imdbId || queued.has(imdbId)) return;
    if (Date.now() < (failedUntil.get(imdbId) ?? 0)) return;
    if (queued.size >= maxQueued) return;
    queued.add(imdbId);
    pump();
  }

  return {
    /** The film's rating as known now; an unknown one is queued for a background read. Never throws. */
    ratingFor(imdbId: string): PosterRating {
      let cached: number | null | undefined;
      try {
        cached = cachedRating(imdbId);
      } catch {
        // Unknown for now, and not read either: a cache that cannot be read is no reason to go upstream.
        return { state: 'pending' };
      }
      if (cached !== undefined) {
        // Due: the rating kept is answered still, and read again in the background.
        try {
          if (isDue(imdbId)) enqueue(imdbId);
        } catch {
          // Read again later.
        }
        return cached === null ? { state: 'none' } : { state: 'known', rating: cached };
      }
      enqueue(imdbId);
      return { state: 'pending' };
    },

    /** Resolves once the queue is empty and no read runs. */
    async whenIdle(): Promise<void> {
      while (running || queued.size > 0) {
        if (running) await running;
        else await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
  };
}

export type PosterRatings = ReturnType<typeof createPosterRatings>;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How long a rating kept is drawn before it is read again: the fewer ratings a film has, the more
 * its average still moves. A film with no average yet is read again daily, for its first one.
 */
export function ratingRefreshIntervalMs(rating: number | null, ratingsCount: number): number {
  if (rating === null) return DAY_MS;
  if (ratingsCount < 1_000) return 2 * DAY_MS;
  if (ratingsCount < 10_000) return 7 * DAY_MS;
  return 30 * DAY_MS;
}

/**
 * A film's average rating as known: the shared community rating cache, else the one kept in the
 * database, through the IMDb to Letterboxd mapping. One known in memory only is kept too.
 */
export function cachedPosterRating(imdbId: string): number | null | undefined {
  if (filmNotOnLetterboxdCache.has(imdbId)) return null;
  const letterboxdFilmId = knownLetterboxdId(imdbId);
  if (!letterboxdFilmId) return undefined;
  const stored = findFilmRating(letterboxdFilmId);
  const inMemory = communityRatingCache.get(letterboxdFilmId);
  if (inMemory) {
    if (!stored) keep(letterboxdFilmId, inMemory.communityRating, inMemory.communityRatings);
    return inMemory.communityRating;
  }
  return stored?.rating;
}

/** Whether the rating kept for the film is due to be read again. */
export function posterRatingDue(imdbId: string): boolean {
  if (filmNotOnLetterboxdCache.has(imdbId)) return false;
  const letterboxdFilmId = knownLetterboxdId(imdbId);
  const stored = letterboxdFilmId ? findFilmRating(letterboxdFilmId) : null;
  return stored !== null && Date.now() - stored.readAt >= ratingRefreshIntervalMs(stored.rating, stored.ratingsCount);
}

/** Keeps a rating in the database; memory still has it when the write fails. */
function keep(letterboxdFilmId: string, rating: number | null, ratingsCount: number): void {
  try {
    saveFilmRating(letterboxdFilmId, rating, ratingsCount, Date.now());
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : 'unknown' }, 'Film rating write failed');
  }
}

/**
 * Reads a film's average rating upstream, every call optional, and keeps it. A film whose mapping
 * is known costs one call (its statistics); an unknown one costs its lookup first. Read only for a
 * film unknown or due, so never from memory.
 */
export function fetchPosterRating(imdbId: string): Promise<number | null> {
  return optionalUpstream(async () => {
    const client = appClient();
    let letterboxdFilmId = knownLetterboxdId(imdbId);
    if (!letterboxdFilmId) {
      const found = await findFilmByImdb(client, imdbId);
      if (!found) {
        filmNotOnLetterboxdCache.set(imdbId, true);
        return null;
      }
      letterboxdFilmId = found.letterboxdFilmId;
    }
    communityRatingCache.delete(letterboxdFilmId);
    const { communityRating, communityRatings } = await getCommunityRating(client, letterboxdFilmId);
    keep(letterboxdFilmId, communityRating, communityRatings);
    return communityRating;
  });
}

/** The one queue of the process: every Unseen poster shares it, and the cache behind it. */
export const posterRatings = createPosterRatings({
  cachedRating: cachedPosterRating,
  fetchRating: fetchPosterRating,
  isDue: posterRatingDue,
  // The error's name only: no film or member in the log.
  onFetchFailed: (error) => logger.debug({ err: (error as Error)?.name }, 'Unseen poster rating read failed'),
});
