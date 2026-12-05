import type { FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { clientIp } from '../lib/client-ip.js';

/**
 * Catalog routes get their own per-IP budget instead of the global one. A member
 * with many lists loads dozens of rows at once (up to 186 catalogs in a minute
 * for one install); refusing them empties the rows in Stremio.
 */
export const catalogRouteConfig = {
  config: { rateLimit: { max: 300, timeWindow: '1 minute' } },
};

export async function setupRateLimit(app: FastifyInstance) {
  await app.register(rateLimit, {
    max: 100,
    timeWindow: '1 minute',
    // Per-route rateLimit configs inherit this key generator.
    keyGenerator: clientIp,
    errorResponseBuilder: () => ({
      error: 'Too many requests',
      code: 'RATE_LIMIT_EXCEEDED',
    }),
  });
}
