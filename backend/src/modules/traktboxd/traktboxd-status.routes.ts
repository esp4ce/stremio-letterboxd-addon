import type { FastifyInstance } from 'fastify';
import { isPolarConfigured } from '../../config/index.js';
import { traktboxdOpeningsForVisitors } from './traktboxd-openings.js';

/**
 * What the public pages of the Traktboxd site say before anyone signs in: whether Follow and
 * Catch-Up are open for everyone, whether a checkout opens on that site, whether Trakt
 * ratings are written, and whether a Catch-Up writes them too. Public, and apart
 * from the routes of that site that are for its pages alone: the site's own server reads this
 * when it makes a page, and names no page; a visitor's browser reads it again, without a cookie.
 * Nothing of any member is read, said or logged.
 */
export async function traktboxdStatusRoutes(app: FastifyInstance) {
  app.get('/traktboxd/status', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (_request, reply) => {
    reply.header('Cache-Control', 'public, max-age=60');
    // `unknown` when the service did not say: answered all the same, and never taken for open.
    const { follow, catchUp } = await traktboxdOpeningsForVisitors();
    // `?session=traktboxd` of the checkout is published with this route: a site told `true` may ask for one.
    // `ratings`: this backend writes the Trakt ratings of a member who turned that switch on, and
    // the site may offer the switch and say what is read for it. Published with the switch itself.
    // `catchUpRatings`: a Catch-Up writes those ratings too, counted in its preview, and the site
    // may say so. Published with that, and said by no backend before it.
    return { follow, catchUp, checkout: isPolarConfigured, ratings: true, catchUpRatings: true };
  });
}
