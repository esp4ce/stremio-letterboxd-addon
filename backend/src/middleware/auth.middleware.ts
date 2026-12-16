import type { FastifyRequest, FastifyReply } from 'fastify';
import { verifyUserToken, type UserTokenPayload } from '../lib/jwt.js';
import { clearSessionCookie, readSessionToken } from '../lib/session-cookie.js';
import { corsOrigins } from '../config/index.js';
import { findUserById, isMember, type Member } from '../db/repositories/user.repository.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

declare module 'fastify' {
  interface FastifyRequest {
    userPayload?: UserTokenPayload;
    /** Set by sessionMiddleware: always an account with a Letterboxd identity. */
    sessionUser?: Member;
  }
}

export async function authMiddleware(
  request: FastifyRequest,
  reply: FastifyReply
) {
  const authHeader = request.headers.authorization;

  if (!authHeader?.startsWith('Bearer ')) {
    return reply.status(401).send({ error: 'Missing authorization header' });
  }

  const token = authHeader.slice(7);
  const payload = await verifyUserToken(token);

  if (!payload) {
    return reply.status(401).send({ error: 'Invalid or expired token' });
  }

  request.userPayload = payload;
}

/**
 * Authenticates any Stremboxd Account, with or without Letterboxd, from the Bearer session
 * the /unseen pages hold in memory. Same revocation rule as sessionMiddleware.
 */
export async function accountSessionMiddleware(request: FastifyRequest, reply: FastifyReply) {
  const token = request.headers.authorization?.startsWith('Bearer ') ? request.headers.authorization.slice(7) : null;
  const payload = token ? await verifyUserToken(token) : null;
  const user = payload ? findUserById(payload.sub) : null;
  if (!payload || !user || (payload.iat ?? 0) <= user.session_epoch) {
    return reply.status(401).send({ error: 'Invalid or expired session', code: 'NO_SESSION' });
  }
  request.userPayload = payload;
}

/**
 * A Stremboxd Account created from Stremio or Nuvio gets no Letterboxd feature
 * until a Letterboxd identity is linked. The session stays valid: it is not cleared.
 */
function sendNoLetterboxd(reply: FastifyReply) {
  return reply.status(401).send({ error: 'This account has no Letterboxd identity', code: 'NO_LETTERBOXD' });
}

/**
 * Authenticates the configuration UI from the httpOnly session cookie.
 * Use for browser-facing routes; authMiddleware stays for Bearer API clients.
 */
export async function sessionMiddleware(
  request: FastifyRequest,
  reply: FastifyReply
) {
  const bearerToken = request.headers.authorization?.startsWith('Bearer ')
    ? request.headers.authorization.slice(7)
    : null;

  // A bearer token can only be attached by JS that already has it, so it
  // carries no cross-site-request-forgery risk the way a cookie does — the
  // Origin check below only matters for the cookie path.
  if (bearerToken) {
    const payload = await verifyUserToken(bearerToken);
    if (!payload) {
      return reply.status(401).send({ error: 'Invalid or expired session', code: 'NO_SESSION' });
    }

    const user = findUserById(payload.sub);
    if (!user || (payload.iat ?? 0) <= user.session_epoch) {
      return reply.status(401).send({ error: 'Invalid or expired session', code: 'NO_SESSION' });
    }

    if (!isMember(user)) return sendNoLetterboxd(reply);
    request.userPayload = payload;
    request.sessionUser = user;
    return;
  }

  // Defence in depth against CSRF: SameSite=Lax already keeps the cookie away
  // from cross-site requests, this rejects anything that claims a foreign origin.
  if (MUTATING_METHODS.has(request.method)) {
    const origin = request.headers.origin;
    if (origin && !corsOrigins.includes(origin)) {
      return reply.status(403).send({ error: 'Forbidden origin' });
    }
  }

  const token = readSessionToken(request);

  if (!token) {
    return reply.status(401).send({ error: 'No active session', code: 'NO_SESSION' });
  }

  const payload = await verifyUserToken(token);

  if (!payload) {
    clearSessionCookie(reply);
    return reply
      .status(401)
      .send({ error: 'Invalid or expired session', code: 'NO_SESSION' });
  }

  const user = findUserById(payload.sub);

  // A token is only good while it was issued after the user's revocation
  // cut-off, so signing out invalidates it server-side and not just locally.
  // iat has second resolution, so a token minted in the same wall-clock
  // second as the revocation must also be rejected (fail closed on ties).
  if (!user || (payload.iat ?? 0) <= user.session_epoch) {
    clearSessionCookie(reply);
    return reply
      .status(401)
      .send({ error: 'Invalid or expired session', code: 'NO_SESSION' });
  }

  if (!isMember(user)) return sendNoLetterboxd(reply);
  request.userPayload = payload;
  request.sessionUser = user;
}
