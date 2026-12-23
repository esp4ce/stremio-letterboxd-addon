import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { traktboxdConfig } from '../../config/index.js';
import { requirePrivateNetwork, requireServiceSecret } from '../../middleware/service-auth.middleware.js';
import { findUserById, getUserPreferences, isMember, type Member } from '../../db/repositories/user.repository.js';
import { findLibraryState } from '../../db/repositories/watched-library.repository.js';
import { getEntitlementStatus } from '../billing/billing.service.js';
import { isValidTimeZone } from '../native-sync/job-rules.js';
import { isSessionKnownRejected } from '../stremio/user-client.service.js';

/** The Stremboxd Account in the body, not the URL: request URLs are logged, account ids never are. */
const bodySchema = z.object({ accountId: z.string().min(1).max(64) });

/**
 * Whether the member's Letterboxd session is known to be expired, from what is already known here:
 * asking never renews a session, the service asks about every member again and again. True when no
 * session is stored, when upstream rejected the stored one, or while their Watched Library is
 * paused for it. A session that expired unnoticed is still reported as live: only a write finds out.
 */
function letterboxdSessionExpired(member: Member): boolean {
  return member.encrypted_refresh_token === null || isSessionKnownRejected(member) || findLibraryState(member.id)?.sessionExpired === true;
}

/**
 * Service routes for the Traktboxd service only: over the private network, with the service secret
 * the two share. It never decides who a member is: it asks here, by their Stremboxd Account.
 */
export async function traktboxdServiceRoutes(app: FastifyInstance) {
  app.addHook('onRequest', requirePrivateNetwork());
  app.addHook('onRequest', requireServiceSecret(traktboxdConfig.serviceSecret));

  app.post(
    '/internal/traktboxd/member',
    // One caller, from one address, for every member: the per-address limit is not for it.
    { config: { rateLimit: false } },
    async (request, reply) => {
      const body = bodySchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send({ error: 'Invalid body' });
      const user = findUserById(body.data.accountId);
      if (!user) return { found: false };
      const { entitled, trustworthy } = await getEntitlementStatus(user.id);
      const timezone = getUserPreferences(user)?.timezone;
      return {
        found: true,
        supporter: entitled,
        confirmed: trustworthy,
        letterboxd: { linked: isMember(user), sessionExpired: isMember(user) && letterboxdSessionExpired(user) },
        // Null when none is known: the service then dates in UTC.
        timezone: timezone && isValidTimeZone(timezone) ? timezone : null,
      };
    },
  );
}
