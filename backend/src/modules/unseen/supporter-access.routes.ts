import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { relayConfig } from '../../config/index.js';
import { findIdentity } from '../../db/repositories/identity.repository.js';
import { requirePrivateNetwork, requireServiceSecret } from '../../middleware/service-auth.middleware.js';
import { getEntitlementStatus } from '../billing/billing.service.js';

/** The Stremio account in the body, not the URL: request URLs are logged, account ids never are. */
const bodySchema = z.object({ stremioUserId: z.string().min(1).max(64) });

/**
 * Service routes for the Unseen relay only (ADR 0005): over the private network, with the service
 * secret. One subscription covers Stremboxd and Unseen, so the relay reads each member's supporter
 * access here, by the Stremio account it knows them by.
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
      const body = bodySchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send({ error: 'Invalid body' });
      const identity = findIdentity('stremio', body.data.stremioUserId);
      // A Stremio account no Stremboxd Account holds has no supporter access.
      if (!identity) return { supporter: false, confirmed: true };
      const { entitled, trustworthy } = await getEntitlementStatus(identity.userId);
      return { supporter: entitled, confirmed: trustworthy };
    },
  );
}
