import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { traktboxdConfig } from '../../config/index.js';
import { requirePrivateNetwork, requireServiceSecret } from '../../middleware/service-auth.middleware.js';
import { findTimeZone, findUserById, isMember, type Member } from '../../db/repositories/user.repository.js';
import { claimTraktIdentity } from '../../db/repositories/identity.repository.js';
import { findLibraryState } from '../../db/repositories/watched-library.repository.js';
import { getEntitlementStatus } from '../billing/billing.service.js';
import { isValidTimeZone } from '../native-sync/job-rules.js';
import { isSessionKnownRejected } from '../stremio/user-client.service.js';

/** The Stremboxd Account in the body, not the URL: request URLs are logged, account ids never are. */
const bodySchema = z.object({ accountId: z.string().min(1).max(64) });
/** The Trakt account by the id Trakt gives it, and nothing else: no token ever comes here. */
const identityBodySchema = bodySchema.extend({ traktUserId: z.string().min(1).max(128) }).strict();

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
      const timezone = findTimeZone(user);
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

  /**
   * Creates the Trakt Linked Identity of an account the service just linked. A refusal is an
   * answer, with its reason: the service then keeps nothing of the link.
   */
  app.post('/internal/traktboxd/identity/link', { config: { rateLimit: false } }, async (request, reply) => {
    const body = identityBodySchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'Invalid body' });
    const user = findUserById(body.data.accountId);
    if (!user) return { status: 'refused', reason: 'no-account' };
    // Trakt signs nobody in: it only joins an account that holds a Letterboxd Linked Identity.
    if (!isMember(user)) return { status: 'refused', reason: 'no-letterboxd' };
    const outcome = claimTraktIdentity(user.id, body.data.traktUserId);
    return outcome === 'linked' ? { status: 'linked' } : { status: 'refused', reason: outcome };
  });
}
