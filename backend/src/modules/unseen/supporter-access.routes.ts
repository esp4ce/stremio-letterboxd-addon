import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { relayConfig } from '../../config/index.js';
import { findIdentity, findIdentityOfUser } from '../../db/repositories/identity.repository.js';
import { requirePrivateNetwork, requireServiceSecret } from '../../middleware/service-auth.middleware.js';
import { getEntitlementStatus } from '../billing/billing.service.js';
import { findWatchedImdbIds } from '../../db/repositories/watched-library.repository.js';
import { findMemberById } from '../../db/repositories/user.repository.js';
import { keepWatchedLibraryFresh } from '../watched-library/watched-library.service.js';

/** The Stremio account in the body, not the URL: request URLs are logged, account ids never are. */
const bodySchema = z.object({ stremioUserId: z.string().min(1).max(64) });

/**
 * The member's platform account: their Stremio one, or their Nuvio one for a member the relay
 * knows by Nuvio alone (esp4ce/unseen-core#19).
 */
const accountSchema = z.union([z.object({ stremioUserId: z.string().min(1).max(64) }), z.object({ nuvioUserId: z.string().min(1).max(64) })]);

/**
 * Service routes for the Unseen relay only (ADR 0005): over the private network, with the service
 * secret. One subscription covers Stremboxd and Unseen, so the relay reads each member's supporter
 * access here, by the Stremio or Nuvio account it knows them by.
 */
export async function unseenServiceRoutes(app: FastifyInstance) {
  app.addHook('onRequest', requirePrivateNetwork());
  app.addHook('onRequest', requireServiceSecret(relayConfig.serviceSecret));

  /**
   * `confirmed: false` means billing could not be reached and `supporter` is the last known
   * answer, or false: the relay keeps what it knew then.
   */
  app.post(
    '/internal/unseen/supporter-access',
    // One caller, from one address, for every member: the per-address limit is not for it.
    { config: { rateLimit: false } },
    async (request, reply) => {
      const body = accountSchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send({ error: 'Invalid body' });
      const identity =
        'stremioUserId' in body.data ? findIdentity('stremio', body.data.stremioUserId) : findIdentity('nuvio', body.data.nuvioUserId);
      // A platform account no Stremboxd Account holds has no supporter access.
      if (!identity) return { supporter: false, confirmed: true };
      const { entitled, trustworthy } = await getEntitlementStatus(identity.userId);
      return { supporter: entitled, confirmed: trustworthy };
    },
  );

  /**
   * Letterboxd as a Seen Source: the member's Watch Flags as their Watched Library stores them, by
   * IMDb id. Only for a Supporter with Letterboxd linked; `unknown` when billing could not be
   * reached, and the relay keeps what it knew. Answers from what is stored, at once: the read
   * keeps the library fresh in the background (see keepWatchedLibraryFresh).
   */
  app.post(
    '/internal/unseen/letterboxd-watch-flags',
    { config: { rateLimit: false } },
    async (request, reply) => {
      const body = bodySchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send({ error: 'Invalid body' });
      const identity = findIdentity('stremio', body.data.stremioUserId);
      if (!identity || !findIdentityOfUser(identity.userId, 'letterboxd')) {
        return { status: 'unavailable', reason: 'no-letterboxd' };
      }
      const { entitled, trustworthy } = await getEntitlementStatus(identity.userId);
      // A "no" billing could not confirm is its fallback, not an answer.
      if (!entitled) return trustworthy ? { status: 'unavailable', reason: 'not-supporter' } : { status: 'unknown' };
      const member = findMemberById(identity.userId);
      if (member) keepWatchedLibraryFresh(member);
      return { status: 'available', ...findWatchedImdbIds(identity.userId) };
    },
  );
}
