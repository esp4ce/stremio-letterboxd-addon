import { isIP } from 'node:net';
import type { FastifyInstance, FastifyRequest } from 'fastify';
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

/**
 * The budget of each poster route, per client. A catalog page asks for all its posters at once, so
 * it is far above the global one: the highest burst seen from a real client is 696 posters in 60
 * seconds (edge logs, 20 to 27 Dec 2026), and this leaves room for two such clients behind one
 * address. It stops one address from asking for image work without end; the work itself stays
 * bounded by the poster fetch slots and the poster cache.
 */
export const posterRouteConfig = {
  config: { rateLimit: { max: 1500, timeWindow: '1 minute' } },
};

/** The first four groups of an IPv6 address, written out in full: its /64. */
function ipv6Network(address: string): string {
  const [head = '', tail] = address.split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === undefined || tail === '' ? [] : tail.split(':');
  // An embedded IPv4 tail ("::ffff:1.2.3.4") stands for two groups.
  const rightGroups = right.length + (right.at(-1)?.includes('.') ? 1 : 0);
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - rightGroups)).fill('0'), ...right];
  return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(':');
}

/**
 * Whom a request counts against. An IPv4 client is its address. An IPv6 subscriber holds a whole
 * /64 and picks addresses in it at will, so the /64 is the client: counted by full address, a new
 * address would be a new budget. An IPv4-mapped address counts as the IPv4 one.
 */
export function rateLimitKey(request: FastifyRequest): string {
  const ip = clientIp(request);
  if (isIP(ip) !== 6) return ip;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  return mapped ? mapped[1]! : `${ipv6Network(ip)}::/64`;
}

export async function setupRateLimit(app: FastifyInstance) {
  await app.register(rateLimit, {
    max: 100,
    timeWindow: '1 minute',
    // Per-route rateLimit configs inherit this key generator.
    keyGenerator: rateLimitKey,
    errorResponseBuilder: () => ({
      error: 'Too many requests',
      code: 'RATE_LIMIT_EXCEEDED',
    }),
  });
}
