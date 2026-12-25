import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isPolarConfigured } from '../../config/index.js';
import { accountSessionMiddleware, sessionMiddleware, traktboxdMemberMiddleware } from '../../middleware/auth.middleware.js';
import type { User } from '../../db/repositories/user.repository.js';
import { createChildLogger } from '../../lib/logger.js';
import { trackEvent } from '../../lib/metrics.js';
import { z } from 'zod';
import { startCheckout, getPortalUrl, getOffer, getEntitlementStatus, FounderUnavailableError, type BillingReturn } from './billing.service.js';

const logger = createChildLogger('billing-routes');

// Not strict: unknown keys (e.g. a client-sent userId) are ignored, never trusted.
const checkoutBodySchema = z.object({ offer: z.enum(['supporter', 'founder']).optional() }).nullish();

// Closed list on purpose: no free text is ever stored.
const reasonBodySchema = z.object({
  reason: z.enum(['auto_log', 'auto_sync', 'stay_signed_in', 'support_project', 'other']),
});

/**
 * `?session=unseen`: the page is Unseen's, and pays for the account signed in to Unseen (any
 * Stremboxd Account, with or without Letterboxd). Both session cookies can travel to this host, so
 * the page says which one it means; otherwise the Stremboxd session, as before.
 */
const isUnseen = (request: FastifyRequest) => (request.query as { session?: unknown } | undefined)?.session === 'unseen';

/**
 * `?session=traktboxd`: the page is the Traktboxd site's, and pays for the account that site shows
 * as signed in, found as that site finds it for everything else (traktboxdMemberMiddleware).
 */
const isTraktboxd = (request: FastifyRequest) => (request.query as { session?: unknown } | undefined)?.session === 'traktboxd';

function billingSessionMiddleware(request: FastifyRequest, reply: FastifyReply) {
  if (isTraktboxd(request)) return traktboxdMemberMiddleware(request, reply);
  return isUnseen(request) ? accountSessionMiddleware(request, reply) : sessionMiddleware(request, reply);
}

/**
 * `&return=account` or `&return=unseen-account`: the Unseen session's request comes from the
 * Accounts tab of Stremboxd's or Unseen's settings, and Polar sends the member back there.
 */
function accountTabOf(request: FastifyRequest): BillingReturn | null {
  const value = (request.query as { return?: unknown } | undefined)?.return;
  return value === 'account' || value === 'unseen-account' ? value : null;
}

/**
 * The account the billing request is for, and where Polar sends the member back to. `portal`: the
 * request opens the subscription portal, not a checkout.
 */
function billingAccountOf(request: FastifyRequest, portal = false): { user: User; returnTo: BillingReturn } {
  // The Traktboxd site says nothing of where to come back to: its home reads a checkout that
  // succeeded, and the portal is opened from the account tab of the member's page.
  if (isTraktboxd(request)) return { user: request.traktboxdMember!, returnTo: portal ? 'traktboxd-account' : 'traktboxd' };
  if (!isUnseen(request)) return { user: request.sessionUser!, returnTo: 'configure' };
  return { user: request.accountUser!, returnTo: accountTabOf(request) ?? 'unseen' };
}

export async function billingRoutes(app: FastifyInstance) {
  // Public: what /pricing shows. Never fails — a Polar outage just hides the Founder block.
  app.get(
    '/billing/offer',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (_request, reply) => {
      reply.header('Cache-Control', 'public, max-age=300');
      return getOffer();
    }
  );

  app.post(
    '/billing/checkout',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      preHandler: billingSessionMiddleware,
    },
    async (request, reply) => {
      if (!isPolarConfigured) {
        return reply.status(503).send({ error: 'Billing is not configured' });
      }
      const { user, returnTo } = billingAccountOf(request);

      const parsed = checkoutBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: 'Invalid offer' });
      }
      const offer = parsed.data?.offer ?? 'supporter';

      // The Traktboxd site offers a Supporter the Founder seat only, and a Founder nothing; it may
      // still show the plans to one who has just paid. Billing is asked at this very moment, and an
      // account it says has what is asked for is given no second checkout. One it could not
      // confirm is not held back.
      if (isTraktboxd(request)) {
        const access = await getEntitlementStatus(user.id, { fresh: true });
        if (access.entitled && access.trustworthy) {
          if (access.founder) return reply.status(409).send({ error: 'This account already has Founder access', code: 'ALREADY_FOUNDER' });
          if (offer === 'supporter') return reply.status(409).send({ error: 'This account already has Supporter access', code: 'ALREADY_SUPPORTER' });
        }
      }

      // The Polar customer is always the session user, never a body field.
      try {
        const url = await startCheckout(user, offer, returnTo);
        return { url };
      } catch (err) {
        if (err instanceof FounderUnavailableError) {
          return err.reason === 'sold_out'
            ? reply.status(410).send({ error: 'Founder seats are gone' })
            : reply.status(404).send({ error: 'No Founder offer' });
        }
        logger.error({ userId: user.id, reason: err instanceof Error ? err.message : 'unknown' }, 'Checkout creation failed');
        return reply.status(502).send({ error: 'Could not start checkout' });
      }
    }
  );

  // Anonymous on purpose: the session only gates who may post, the event never carries a user id.
  app.post(
    '/billing/reason',
    {
      config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
      preHandler: sessionMiddleware,
    },
    async (request, reply) => {
      const parsed = reasonBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: 'Invalid reason' });
      }
      trackEvent('supporter_reason', undefined, { reason: parsed.data.reason });
      return reply.status(204).send();
    }
  );

  app.get(
    '/billing/portal',
    {
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      preHandler: billingSessionMiddleware,
    },
    async (request, reply) => {
      if (!isPolarConfigured) {
        return reply.status(503).send({ error: 'Billing is not configured' });
      }
      const { user, returnTo } = billingAccountOf(request, true);

      let portalUrl: string | null;
      try {
        portalUrl = await getPortalUrl(user.id, returnTo);
      } catch (err) {
        logger.error({ userId: user.id, reason: err instanceof Error ? err.message : 'unknown' }, 'Portal session creation failed');
        return reply.status(502).send({ error: 'Could not open the subscription portal' });
      }

      if (!portalUrl) {
        return reply.status(404).send({ error: 'No subscription found' });
      }
      return reply.redirect(portalUrl, 302);
    }
  );
}
