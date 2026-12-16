import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { signJwtToken, signUserToken, verifyJwtToken } from '../../lib/jwt.js';
import { findIdentity } from '../../db/repositories/identity.repository.js';
import { createAccountWithIdentity, findUserById, updateLastLogin, type User } from '../../db/repositories/user.repository.js';
import { createStremioLinkCode, readStremioLink, RelayUnavailableError } from './relay-client.js';

/** A ticket binds a link code to the browser that asked for it (see linkStremio). */
const LINK_TICKET_PURPOSE = 'stremio-link';
const LINK_TICKET_TTL = '10m';

const linkBodySchema = z.object({ ticket: z.string().min(1).max(2048) });

/**
 * The code a ticket was issued for, or null. Stremio link codes are 4 characters:
 * accepting a bare code would let anyone enumerate codes other people just
 * confirmed and take over their Stremio account here.
 */
async function codeFromTicket(ticket: string): Promise<string | null> {
  const payload = await verifyJwtToken(ticket);
  if (payload?.['purpose'] !== LINK_TICKET_PURPOSE) return null;
  const code = payload['code'];
  return typeof code === 'string' && code.length > 0 ? code : null;
}

/** The Stremboxd Account this Stremio account signs in to, created on first link. */
function signInWithStremio(stremioUserId: string): User {
  const identity = findIdentity('stremio', stremioUserId);
  const existing = identity ? findUserById(identity.userId) : null;
  if (existing) {
    updateLastLogin(existing.id);
    return existing;
  }
  return createAccountWithIdentity('stremio', stremioUserId);
}

function sendRelayUnavailable(reply: FastifyReply) {
  return reply.status(503).header('Retry-After', '30').send({ error: 'Unseen is unavailable, try again shortly', code: 'RELAY_UNAVAILABLE' });
}

export async function unseenRoutes(app: FastifyInstance) {
  app.post(
    '/unseen/stremio/link-codes',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (_request, reply) => {
      try {
        const linkCode = await createStremioLinkCode();
        const ticket = await signJwtToken({ purpose: LINK_TICKET_PURPOSE, code: linkCode.code }, LINK_TICKET_TTL);
        return { ...linkCode, ticket };
      } catch (error) {
        if (error instanceof RelayUnavailableError) return sendRelayUnavailable(reply);
        throw error;
      }
    },
  );

  app.post(
    '/unseen/stremio/links',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const body = linkBodySchema.safeParse(request.body);
      const code = body.success ? await codeFromTicket(body.data.ticket) : null;
      if (!code) return reply.status(400).send({ error: 'Invalid or expired link ticket', code: 'INVALID_TICKET' });

      try {
        const link = await readStremioLink(code);
        if (link.status === 'pending') return { status: 'pending' };

        const user = signInWithStremio(link.stremioUserId);
        // Like a Letterboxd sign-in without a persisted session, the token is held
        // in the page's memory only (see /auth/login).
        const token = await signUserToken({ userId: user.id, letterboxdId: user.letterboxd_id, username: user.letterboxd_username });
        return { status: 'linked', token };
      } catch (error) {
        if (error instanceof RelayUnavailableError) return sendRelayUnavailable(reply);
        throw error;
      }
    },
  );
}
