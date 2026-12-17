import type { FastifyInstance, FastifyRequest } from 'fastify';
import { unseenPosterConfig } from '../../config/index.js';
import { createChildLogger } from '../../lib/logger.js';
import { generateRatedPoster, isAllowedPosterUrl } from '../stremio/poster.service.js';
import { posterRatings as sharedPosterRatings, type PosterRating, type PosterRatings } from './poster-ratings.js';

const logger = createChildLogger('unseen-poster');

const IMDB_ID = /^tt\d{1,10}$/;

/**
 * How long a client keeps the image. A known rating is drawn for good, as /poster does, and so is
 * a poster with no film to rate; a film known to have no rating is asked again the next day; an
 * unknown rating, or one not read while the switch is off, within the hour, by when the
 * background read has likely cached it.
 */
const CACHE_CONTROL: Record<PosterRating['state'] | 'unrated' | 'off', string> = {
  known: 'public, max-age=2592000, immutable',
  unrated: 'public, max-age=2592000, immutable',
  none: 'public, max-age=86400',
  pending: 'public, max-age=3600',
  off: 'public, max-age=3600',
};

export interface UnseenPosterRoutesOptions {
  ratings?: Pick<PosterRatings, 'ratingFor'>;
  /** Whether ratings are read at all; the switch UNSEEN_POSTER_RATINGS by default. */
  ratingsOn?: () => boolean;
}

/**
 * The poster of a title in a Supporter's catalog served through Unseen: the relay points it here
 * (ADR 0005, esp4ce/unseen-core#18) with the original poster URL, the film's IMDb id and, for a
 * title the member has seen, `seen=1`. Draws the Letterboxd average rating when known and the
 * "Seen" badge; never waits for a rating. The request carries no member id, key or addon URL.
 */
export async function unseenPosterRoutes(app: FastifyInstance, options: UnseenPosterRoutesOptions = {}) {
  const ratings = options.ratings ?? sharedPosterRatings;
  const ratingsOn = options.ratingsOn ?? (() => unseenPosterConfig.ratings);

  app.get(
    '/unseen/poster',
    // Every poster of a catalog page comes at once, as for /poster: the image work is bounded
    // by the poster fetch slots and the poster cache, the rating reads by their own queue.
    { config: { rateLimit: false } },
    async (request: FastifyRequest<{ Querystring: { url?: string; imdb?: string; seen?: string } }>, reply) => {
      const { url, imdb, seen } = request.query;
      if (typeof url !== 'string' || !isAllowedPosterUrl(url)) return reply.status(400).send({ error: 'Invalid poster URL' });
      if (imdb !== undefined && (typeof imdb !== 'string' || !IMDB_ID.test(imdb))) {
        return reply.status(400).send({ error: 'Invalid IMDb id' });
      }
      if (seen !== undefined && seen !== '1') return reply.status(400).send({ error: 'Invalid seen parameter' });
      if (imdb === undefined && seen === undefined) return reply.status(400).send({ error: 'Missing imdb or seen parameter' });

      // Off: no rating is read, not even from the cache, and none is fetched.
      const rating: PosterRating | null = imdb !== undefined && ratingsOn() ? ratings.ratingFor(imdb) : null;
      const cacheFor = rating?.state ?? (imdb === undefined ? 'unrated' : 'off');
      try {
        const image = await generateRatedPoster(url, rating?.state === 'known' ? rating.rating : undefined, undefined, seen === '1');
        return reply.header('Content-Type', 'image/jpeg').header('Cache-Control', CACHE_CONTROL[cacheFor]).send(image);
      } catch (error) {
        // The error's name only: the query tells which film a client shows as seen.
        logger.warn({ err: (error as Error)?.name }, 'Unseen poster failed');
        return reply.status(502).send({ error: 'Poster unavailable' });
      }
    },
  );
}
