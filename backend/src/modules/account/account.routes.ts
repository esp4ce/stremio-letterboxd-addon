import type { FastifyInstance, FastifyReply } from 'fastify';
import { siteOnly } from '../../middleware/site-only.middleware.js';
import { z } from 'zod';
import { accountSessionMiddleware, readStremboxdSessionMember } from '../../middleware/auth.middleware.js';
import { clearSessionCookie, clearUnseenSessionCookie } from '../../lib/session-cookie.js';
import { accountView, startUnseenSession } from './account-session.js';
import { AccountChangeError, deleteAccount, unlinkIdentity } from './account.service.js';

const unlinkBodySchema = z.object({ provider: z.enum(['letterboxd', 'stremio', 'nuvio']) });
/** The page asks the member to confirm; a request without it deletes nothing. */
const deleteBodySchema = z.object({ confirm: z.literal(true) });

/** An unlink or deletion that was not made; nothing changed. */
function sendAccountChangeError(reply: FastifyReply, error: AccountChangeError) {
  switch (error.code) {
    case 'NOT_LINKED':
      return reply.status(404).send({ error: 'This platform is not linked to your account', code: error.code });
    case 'LAST_IDENTITY':
      return reply
        .status(409)
        .send({ error: 'This is the only way left to sign in to your account: delete the account instead', code: error.code });
    case 'RESTORE_FAILED':
      return reply
        .status(503)
        .header('Retry-After', '30')
        .send({ error: 'Your addons could not be restored, so nothing was changed: try again shortly', code: error.code });
    case 'RELAY_UNAVAILABLE':
      return reply.status(503).header('Retry-After', '30').send({ error: 'Unseen is unavailable, try again shortly', code: error.code });
  }
}

/**
 * The Accounts tab of either site: the member manages their Stremboxd Account (Linked Identities, deletion), signed in
 * to Unseen with any identity. Supporter access and the portal come from /unseen/session and
 * /billing/portal?session=unseen.
 */
export async function accountRoutes(app: FastifyInstance) {
  // Every route here is called by the sites alone.
  app.addHook('preValidation', siteOnly);

  app.post(
    '/account/identities/unlink',
    { preHandler: accountSessionMiddleware, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = unlinkBodySchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send({ error: 'Invalid body', code: 'INVALID_BODY' });
      try {
        const user = await unlinkIdentity(request.accountUser!, body.data.provider);
        // A fresh token: the old one may still name the Letterboxd account just unlinked.
        await startUnseenSession(reply, user);
        return accountView(user);
      } catch (error) {
        if (error instanceof AccountChangeError) return sendAccountChangeError(reply, error);
        throw error;
      }
    },
  );

  app.post(
    '/account/delete',
    { preHandler: accountSessionMiddleware, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = deleteBodySchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send({ error: 'Invalid body', code: 'INVALID_BODY' });
      const user = request.accountUser!;
      // Read before the account goes: the Stremboxd session of another account is left as it is.
      const stremboxdSession = await readStremboxdSessionMember(request);
      try {
        await deleteAccount(user);
      } catch (error) {
        if (error instanceof AccountChangeError) return sendAccountChangeError(reply, error);
        throw error;
      }
      clearUnseenSessionCookie(reply);
      if (stremboxdSession?.id === user.id) clearSessionCookie(reply);
      return { success: true };
    },
  );
}
