import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Only the Unseen relay may call a service route: it sends the service secret both share, as the
 * main backend does when it calls the relay. Comparing digests keeps the check constant-time
 * whatever the length of what was sent. Without a secret configured, nobody gets in.
 */
export function requireServiceSecret(secret: string | undefined) {
  const expected = secret ? digest(`Bearer ${secret}`) : null;
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const sent = request.headers.authorization ?? '';
    if (!expected || !timingSafeEqual(digest(sent), expected)) {
      return reply.status(401).send({ error: 'Unauthorized' });
    }
  };
}

/** Hosts the relay reaches the backend by: Railway's private network, or this machine in development. */
function isPrivateHost(host: string | undefined): boolean {
  const name = (host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  return name.endsWith('.railway.internal') || name === 'localhost' || name === '127.0.0.1' || name === '::1';
}

/**
 * Railway's edge routes by Host, so a request from the Internet never carries a private one:
 * service routes answer 404 on the public domain, and a leaked service secret alone reads nothing.
 */
export function requirePrivateNetwork() {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isPrivateHost(request.headers.host)) return reply.status(404).send({ error: 'Not found' });
  };
}
