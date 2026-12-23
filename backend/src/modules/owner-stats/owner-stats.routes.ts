import type { FastifyInstance } from 'fastify';
import { config } from '../../config/index.js';
import { getOwnerStats, type OwnerStats } from './owner-stats.service.js';

/** The member counts scan a week of events: one scan serves every read of this long. */
const STATS_TTL_MS = 5 * 60 * 1000;

/**
 * The owner's own figures, for a client that can send no header: the path is the secret, so
 * without OWNER_STATS_PATH there is no route at all and any path answers the usual 404.
 */
export async function ownerStatsRoutes(app: FastifyInstance) {
  const secretPath = config.OWNER_STATS_PATH;
  if (!secretPath) return;

  let last: { stats: OwnerStats; at: number } | null = null;

  app.get(`/${secretPath}/stats`, async (_request, reply) => {
    const now = Date.now();
    if (!last || now - last.at >= STATS_TTL_MS) {
      last = { stats: await getOwnerStats(new Date(now)), at: now };
    }
    return reply
      .header('Cache-Control', 'private, no-store')
      .header('X-Robots-Tag', 'noindex')
      .send(last.stats);
  });
}
