import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { relayConfig, unseenPosterConfig } from '../../config/index.js';
import { requirePrivateNetwork, requireServiceSecret } from '../../middleware/service-auth.middleware.js';
import { posterRatings as sharedPosterRatings, type PosterRatings } from './poster-ratings.js';

/** The films of one catalog page, by IMDb id. */
const bodySchema = z.object({ imdbIds: z.array(z.string().regex(/^tt\d{1,10}$/)).max(200) });

export interface UnseenPosterRatingsServiceRoutesOptions {
  ratings?: Pick<PosterRatings, 'ratingFor'>;
  /** Whether ratings are read at all; the switch UNSEEN_POSTER_RATINGS by default. */
  ratingsOn?: () => boolean;
}

/**
 * For the Unseen relay only (ADR 0005), over the private network with the service secret: which
 * films of a catalog page have their Letterboxd rating known now. The relay points only those
 * posters at /unseen/poster, so a device never keeps a copy drawn before the rating was read
 * (esp4ce/unseen-core#18); the others are queued for the background read, and asked about again
 * on a later page. Never waits on a read. The body holds film ids only, never a member.
 */
export async function unseenPosterRatingsServiceRoutes(app: FastifyInstance, options: UnseenPosterRatingsServiceRoutesOptions = {}) {
  const ratings = options.ratings ?? sharedPosterRatings;
  const ratingsOn = options.ratingsOn ?? (() => unseenPosterConfig.ratings);

  app.addHook('onRequest', requirePrivateNetwork());
  app.addHook('onRequest', requireServiceSecret(relayConfig.serviceSecret));

  app.post(
    '/internal/unseen/poster-ratings',
    // One caller, from one address, for every member: the per-address limit is not for it.
    { config: { rateLimit: false } },
    async (request, reply) => {
      const body = bodySchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send({ error: 'Invalid body' });
      // Off: no rating is read, not even from the cache, and none is fetched.
      if (!ratingsOn()) return { known: [] };
      const known = [...new Set(body.data.imdbIds)].filter((imdbId) => ratings.ratingFor(imdbId).state === 'known');
      return { known };
    },
  );
}
