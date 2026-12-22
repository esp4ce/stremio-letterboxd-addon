import type { FastifyReply, FastifyRequest } from 'fastify';
import { accessConfig, corsOrigins, polarConfig } from '../config/index.js';
import { countOutsideRequest } from '../lib/access-counts.js';

/**
 * For the routes only the two sites call. A browser names its page's origin on every request to
 * another address, and the page cannot change it: a request that names neither site was not sent
 * by one of them. Hooked on `preValidation`: after the rate limit, so a refused request still
 * counts against its sender, and before the body is validated or any session read, since a token
 * does not stand in for the origin.
 *
 * Every such request is counted, by route (lib/access-counts.ts); it is refused only when
 * SITE_ONLY_ROUTES is `enforce`. A program that is not a browser writes its own headers: a route
 * that must hold against one asks for a human check as well (lib/human-check.ts).
 */
export async function siteOnly(request: FastifyRequest, reply: FastifyReply) {
  const origin = request.headers.origin;
  if (typeof origin === 'string' && corsOrigins.includes(origin)) return;

  countOutsideRequest(request.routeOptions.url ?? 'unknown', origin === undefined ? 'absent' : 'foreign');
  if (accessConfig.siteOnlyRoutes !== 'enforce') return;
  return reply.status(403).send({ error: `Use Stremboxd from ${polarConfig.frontendUrl}`, code: 'SITE_ONLY' });
}
