import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { signJwtToken } from '../../lib/jwt.js';
import { config } from '../../config/index.js';
import { verifyDashboardAuth } from './dashboard.middleware.js';
import { getSystemMetrics, getDatabaseMetrics, generateAlerts } from '../../lib/system-metrics.js';
import {
  getTopUsers, getMetricsSummary, getTotalUniqueUsers, getPeakHours,
  getTopStreamedFilms, getTopAccessedLists, getActionBreakdown, getTopActionedFilms, getCatalogBreakdown,
  getUnseenConversion,
} from '../../lib/metrics.js';
import { getCacheStats, getCacheMetrics, cinemetaCache, listNameCache } from '../../lib/cache.js';
import { getFullFilmInfoFromCinemeta } from '../stremio/meta.service.js';
import { callWithAppToken } from '../../lib/app-client.js';
import { getList as rawGetList, getFilmByLid as rawGetFilmByLid } from '../letterboxd/letterboxd.client.js';
import { createChildLogger } from '../../lib/logger.js';
import { mapConcurrent } from '../../lib/concurrency.js';
import { LRUCache } from 'lru-cache';

const logger = createChildLogger('dashboard');

// Dashboard endpoints are polled every ~5s by the frontend — cache results for
// 30s so repeated hits don't re-run expensive SQL aggregations and Cinemeta/API
// enrichment on every request.
const dashboardCache = new LRUCache<string, object>({
  max: 50,
  ttl: 30 * 1000,
});

function cached<T>(key: string, fn: () => T): T {
  const hit = dashboardCache.get(key) as T | undefined;
  if (hit !== undefined) return hit;
  const value = fn();
  dashboardCache.set(key, value as unknown as NonNullable<unknown>);
  return value;
}

async function cachedAsync<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = dashboardCache.get(key) as T | undefined;
  if (hit !== undefined) return hit;
  const value = await fn();
  dashboardCache.set(key, value as unknown as NonNullable<unknown>);
  return value;
}

const loginSchema = z.object({
  password: z.string(),
});

const digest = (value: string) => createHash('sha256').update(value).digest();

/** Compared by digest, so the time taken says nothing of how much of a guess was right, or of its length. */
function samePassword(sent: string, expected: string): boolean {
  return timingSafeEqual(digest(sent), digest(expected));
}

export async function dashboardRoutes(app: FastifyInstance) {
  // Public auth endpoint. One password and nothing else guards the dashboard, so guesses are
  // counted apart from the rest: 5 per client per 15 minutes, right or wrong.
  app.post<{
    Body: z.infer<typeof loginSchema>;
  }>('/api/dashboard/auth', { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const body = loginSchema.safeParse(request.body);

    if (!body.success) {
      return reply.status(400).send({ error: 'Invalid request body' });
    }

    if (!samePassword(body.data.password, config.DASHBOARD_PASSWORD)) {
      return reply.status(401).send({ error: 'Invalid password' });
    }

    // Generate JWT with admin role (7 days expiry)
    const token = await signJwtToken({ sub: 'dashboard', role: 'admin' }, '7d');

    return { token };
  });

  // Protected endpoint: detailed system health
  app.get('/health/detailed', {
    preHandler: verifyDashboardAuth,
    handler: async () => cached('health:detailed', () => {
      const systemMetrics = getSystemMetrics();
      const dbMetrics = getDatabaseMetrics();
      const cacheStats = getCacheStats();
      const alerts = generateAlerts(systemMetrics, dbMetrics);

      return {
        system: systemMetrics,
        database: dbMetrics,
        caches: cacheStats,
        cacheHitRates: getCacheMetrics(),
        alerts,
      };
    }),
  });

  // Protected endpoint: top users with real usernames
  app.get<{
    Querystring: { days?: string; limit?: string };
  }>(
    '/metrics/users',
    {
      preHandler: verifyDashboardAuth,
    },
    async (request) => {
      const days = request.query.days ? parseInt(request.query.days, 10) : 30;
      const limit = request.query.limit ? parseInt(request.query.limit, 10) : 50;

      const clampedDays = days === 0 ? 0 : Math.min(Math.max(days, 1), 365);
      const clampedLimit = Math.min(Math.max(limit, 1), 100);

      return cached(`metrics:users:${clampedDays}:${clampedLimit}`, () =>
        getTopUsers(clampedDays, clampedLimit)
      );
    }
  );

  // Protected endpoint: enriched metrics summary
  app.get<{
    Querystring: { days?: string };
  }>(
    '/metrics/summary',
    {
      preHandler: verifyDashboardAuth,
    },
    async (request) => {
      const days = request.query.days ? parseInt(request.query.days, 10) : 30;
      const clampedDays = days === 0 ? 0 : Math.min(Math.max(days, 1), 365);

      return cached(`metrics:summary:${clampedDays}`, () => getMetricsSummary(clampedDays, true));
    }
  );

  // Protected endpoint: free → Supporter conversion at D+30 of the accounts created on Unseen.
  // Counts only; one scan of users, cheap enough to run uncached.
  app.get('/metrics/unseen-conversion', { preHandler: verifyDashboardAuth }, async () => getUnseenConversion());

  // Protected endpoint: anonymous + audience metrics
  app.get<{
    Querystring: { days?: string };
  }>(
    '/metrics/anonymous',
    {
      preHandler: verifyDashboardAuth,
    },
    async (request) => {
      const days = request.query.days ? parseInt(request.query.days, 10) : 30;
      const clampedDays = days === 0 ? 0 : Math.min(Math.max(days, 1), 365);

      return cachedAsync(`metrics:anonymous:${clampedDays}`, async () => {
      const topFilms = getTopStreamedFilms(clampedDays, 15);
      const topLists = getTopAccessedLists(clampedDays, 15);
      const topActionedFilms = getTopActionedFilms(clampedDays, 15);

      // Resolve film titles: imdbId → Cinemeta, filmId → letterboxd-client
      const titleMap = new Map<string, string>(); // key = imdbId or filmId

      // 1. Collect all imdbIds
      const imdbIds = new Set<string>();
      for (const f of topFilms) imdbIds.add(f.imdbId);
      for (const f of topActionedFilms) if (f.imdbId) imdbIds.add(f.imdbId);

      // 2. Resolve imdbId → title via Cinemeta (5 concurrent max)
      await mapConcurrent([...imdbIds], 5, async (imdbId) => {
        try {
          const cached = cinemetaCache.get(imdbId);
          if (cached) {
            titleMap.set(imdbId, cached.year ? `${cached.name} (${cached.year})` : cached.name);
            return;
          }
          const data = await getFullFilmInfoFromCinemeta(imdbId);
          if (data) {
            titleMap.set(imdbId, data.year ? `${data.name} (${data.year})` : data.name);
          }
        } catch (err) {
          logger.warn({ err, imdbId }, 'Failed to resolve film title from Cinemeta');
        }
      });

      // 3. Resolve Letterboxd filmId → title for actioned films without imdbId (3 concurrent max)
      const unresolvedLids = topActionedFilms.filter((f) => !f.imdbId || !titleMap.has(f.imdbId));
      const lidSet = [...new Set(unresolvedLids.map((f) => f.filmId))].filter((lid) => !titleMap.has(lid));
      await mapConcurrent(lidSet, 3, async (lid) => {
        try {
          const film = await callWithAppToken((token) => rawGetFilmByLid(token, lid));
          titleMap.set(lid, film.releaseYear ? `${film.name} (${film.releaseYear})` : film.name);
        } catch (err) {
          logger.warn({ err, lid }, 'Failed to resolve film title from Letterboxd');
        }
      });

      // 4. Resolve list names from cache or API (3 concurrent max)
      const unresolvedLists = topLists.filter((l) => !l.listName);
      for (const list of unresolvedLists) {
        const cached = listNameCache.get(list.listId);
        if (cached) { list.listName = cached; }
      }
      await mapConcurrent(unresolvedLists.filter((l) => !l.listName), 3, async (list) => {
        try {
          const listData = await callWithAppToken((token) => rawGetList(token, list.listId));
          list.listName = listData.name;
          listNameCache.set(list.listId, listData.name);
        } catch (err) {
          logger.warn({ err, listId: list.listId }, 'Failed to resolve list name');
        }
      });

      // Enrich films: try imdbId first, then filmId
      const enrichFilm = <T extends { imdbId?: string; filmId?: string }>(f: T) => ({
        ...f,
        title: (f.imdbId && titleMap.get(f.imdbId)) ?? (f.filmId && titleMap.get(f.filmId)),
      });

      return {
        uniqueUsers: getTotalUniqueUsers(),
        peakHours: getPeakHours(clampedDays),
        topFilms: topFilms.map(enrichFilm),
        topLists,
        actions: getActionBreakdown(clampedDays),
        topActionedFilms: topActionedFilms.map(enrichFilm),
        catalogBreakdown: getCatalogBreakdown(clampedDays),
      };
      });
    }
  );
}
