import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { findMemberById, getUserPreferences } from '../../db/repositories/user.repository.js';
import { countDiaryJobsForDay, enqueueJob, hasRecentDiaryJob } from '../../db/repositories/native-sync-job.repository.js';
import { clientIp } from '../../lib/client-ip.js';
import { createChildLogger } from '../../lib/logger.js';
import { servePersonalAddress } from '../stremio/personal-address.js';
import { parseLibraryExtra, parsePlayerExtra } from './event-parser.js';
import { requestProfileCheck } from './profile-check.js';
import { draftFromLibraryEvent, draftFromPlayerEvent, type JobDraft } from './job-rules.js';

const logger = createChildLogger('native-sync-routes');

const IMDB_ID = /^tt\d{1,10}$/;
const OK = { success: true } as const;
// Keyed by member, not address: a leaked manifest URL must not let one source flood a member's queue.
const RATE_LIMIT = {
  rateLimit: {
    max: 120,
    timeWindow: '1 minute',
    keyGenerator: (request: FastifyRequest) => `native-sync:${(request.params as { userId?: string }).userId ?? clientIp(request)}`,
  },
};
/** No one finishes more films in a day; anything beyond is forged traffic. */
const MAX_DIARY_JOBS_PER_DAY = 10;
/** One viewing can straddle midnight: a diary job this recent for the same film is the same viewing. */
const SAME_VIEWING_MS = 6 * 60 * 60 * 1000;

type EventRequest = FastifyRequest<{ Params: { userId: string; type: string; id: string; extra: string } }>;

function draftFor(resource: 'player' | 'library', extra: string, now: Date, timezone?: string): JobDraft | null {
  if (resource === 'player') {
    const event = parsePlayerExtra(extra);
    return event ? draftFromPlayerEvent(event, now, timezone) : null;
  }
  const event = parseLibraryExtra(extra);
  return event ? draftFromLibraryEvent(event, now, timezone) : null;
}

function handler(resource: 'player' | 'library') {
  return async (request: EventRequest, reply: FastifyReply) => {
    reply.header('Access-Control-Allow-Origin', '*');
    const { userId, type, id, extra } = request.params;

    try {
      if (type !== 'movie' || !IMDB_ID.test(id)) return OK;

      const user = findMemberById(userId);
      if (!user?.encrypted_refresh_token) return OK;

      const preferences = getUserPreferences(user);
      if (preferences?.nativeSync !== true) return OK;
      // The event may come from a new Stremio Profile, born with Native Sync on (ADR 0007).
      requestProfileCheck(userId);

      const now = new Date();
      const draft = draftFor(resource, extra, now, preferences.timezone);
      if (!draft) return OK;
      if (draft.kind === 'diary') {
        const since = new Date(now.getTime() - SAME_VIEWING_MS).toISOString();
        if (hasRecentDiaryJob(userId, id, since)) return OK;
        if (countDiaryJobsForDay(userId, draft.localDate) >= MAX_DIARY_JOBS_PER_DAY) return OK;
      }
      if (enqueueJob({ userId, imdbId: id, ...draft })) {
        logger.info({ userId, kind: draft.kind }, 'Native sync job queued');
      }
    } catch (err) {
      // Stremio ignores the response: never let an event turn into an error page.
      logger.warn({ userId, reason: err instanceof Error ? err.name : 'unknown' }, 'Native sync event dropped');
    }
    return OK;
  };
}

export async function nativeSyncRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', servePersonalAddress);
  app.get('/stremio/:userId/player/:type/:id/:extra.json', { config: RATE_LIMIT }, handler('player'));
  app.get('/stremio/:userId/library/:type/:id/:extra.json', { config: RATE_LIMIT }, handler('library'));
}
