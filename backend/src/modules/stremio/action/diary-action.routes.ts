import type { FastifyInstance, FastifyReply } from 'fastify';
import { findUserById, getUserPreferences } from '../../../db/repositories/user.repository.js';
import { invalidateUserCatalogs, userRatingCache } from '../../../lib/cache.js';
import { verifyAction } from '../../../lib/action-sign.js';
import { createChildLogger } from '../../../lib/logger.js';
import { trackEvent } from '../../../lib/metrics.js';
import { polarConfig } from '../../../config/index.js';
import { getEntitlement } from '../../billing/billing.service.js';
import { localDateIn } from '../../native-sync/job-rules.js';
import { formatDiaryDate } from '../catalog.service.js';
import { createClientForUser } from '../user-client.service.js';
import { hasDiaryEntryOn } from './diary-entry.js';
import {
  sendHtml,
  buildErrorPage,
  buildActionSuccessPage,
  buildDiaryLogPage,
  buildDiaryLockedPage,
  buildDiaryDuplicatePage,
} from './action-html.js';

const logger = createChildLogger('diary-action');

const IMDB_REGEX = /^tt\d{1,10}$/;
/** 0.5 to 5 in half steps, or none */
const RATING_REGEX = /^(none|0\.5|[1-4](\.5)?|5)$/;
const FLAG_REGEX = /^[01]$/;

const paramsSchema = {
  type: 'object' as const,
  properties: {
    userId: { type: 'string' as const, pattern: '^[0-9a-f]{32}$' },
    filmId: { type: 'string' as const, pattern: '^[a-zA-Z0-9]+$' },
  },
  required: ['userId', 'filmId'] as const,
};

const routeConfig = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } }, schema: { params: paramsSchema } };

interface DiaryParams {
  userId: string;
  filmId: string;
}

function deepLinkFor(rawImdbId: string | undefined): { imdbId: string | undefined; stremioDeepLink: string | null } {
  const imdbId = rawImdbId && IMDB_REGEX.test(rawImdbId) ? rawImdbId : undefined;
  return { imdbId, stremioDeepLink: imdbId ? `stremio:///detail/movie/${imdbId}` : null };
}

/** Supporter access is checked on every click; an unreachable billing service counts as no access. */
async function sendLockedUnlessSupporter(reply: FastifyReply, userId: string, filmId: string, stremioDeepLink: string | null): Promise<boolean> {
  if (await getEntitlement(userId).catch(() => false)) return false;
  trackEvent('diary_locked_click', userId, { filmId });
  sendHtml(reply, buildDiaryLockedPage({ pricingUrl: new URL('/pricing', polarConfig.frontendUrl).toString(), stremioDeepLink }));
  return true;
}

export function registerDiaryActionRoutes(app: FastifyInstance): void {
  app.get<{ Params: DiaryParams; Querystring: { imdb?: string; name?: string; tok?: string } }>(
    '/action/:userId/diary/:filmId',
    routeConfig,
    async (request, reply) => {
      const { userId, filmId } = request.params;
      const { tok } = request.query;
      if (!tok || !verifyAction(userId, filmId, 'diary', tok)) return sendHtml(reply, buildErrorPage('Forbidden'), 403);
      if (!findUserById(userId)) return sendHtml(reply, buildErrorPage('User not found', 'Please re-install the addon.'), 404);

      const { imdbId, stremioDeepLink } = deepLinkFor(request.query.imdb);
      if (await sendLockedUnlessSupporter(reply, userId, filmId, stremioDeepLink)) return;

      const filmName = request.query.name || 'this film';
      const submitBase = `/action/${userId}/diary/${filmId}/submit?imdb=${imdbId ?? ''}&name=${encodeURIComponent(filmName)}&tok=${tok}&`;
      return sendHtml(reply, buildDiaryLogPage({ filmName, submitBase, stremioDeepLink }));
    },
  );

  app.get<{ Params: DiaryParams; Querystring: { rating?: string; like?: string; again?: string; imdb?: string; name?: string; tok?: string } }>(
    '/action/:userId/diary/:filmId/submit',
    routeConfig,
    async (request, reply) => {
      const { userId, filmId } = request.params;
      const { tok, rating: ratingParam, like: likeParam, again: againParam = '0' } = request.query;
      if (!tok || !verifyAction(userId, filmId, 'diary', tok)) return sendHtml(reply, buildErrorPage('Forbidden'), 403);

      const user = findUserById(userId);
      if (!user) return sendHtml(reply, buildErrorPage('User not found', 'Please re-install the addon.'), 404);

      if (!ratingParam || !RATING_REGEX.test(ratingParam) || !likeParam || !FLAG_REGEX.test(likeParam) || !FLAG_REGEX.test(againParam)) {
        return sendHtml(reply, buildErrorPage('Invalid request'), 400);
      }
      const rating = ratingParam === 'none' ? undefined : Number(ratingParam);
      const like = likeParam === '1' ? true : undefined;
      const again = againParam === '1';

      const { imdbId, stremioDeepLink } = deepLinkFor(request.query.imdb);
      if (await sendLockedUnlessSupporter(reply, userId, filmId, stremioDeepLink)) return;

      const diaryDate = localDateIn(new Date(), getUserPreferences(user)?.timezone);

      try {
        const client = await createClientForUser(user);

        if (!again && (await hasDiaryEntryOn(client, filmId, diaryDate))) {
          trackEvent('diary_duplicate_shown', userId, { filmId });
          const filmName = request.query.name || 'This film';
          const logAgainUrl = `/action/${userId}/diary/${filmId}/submit?rating=${ratingParam}&like=${likeParam}&again=1&imdb=${imdbId ?? ''}&name=${encodeURIComponent(filmName)}&tok=${tok}`;
          return sendHtml(reply, buildDiaryDuplicatePage({ filmName, logAgainUrl, stremioDeepLink }));
        }

        const relationship = await client.getFilmRelationship(filmId);
        await client.createDiaryEntry({
          filmId,
          diaryDate,
          rewatch: relationship.watched,
          ...(rating !== undefined && { rating }),
          ...(like !== undefined && { like }),
        });

        userRatingCache.delete(`rating:${userId}:${filmId}`);
        invalidateUserCatalogs(userId);
        trackEvent('action_diary', userId, { filmId, rated: rating !== undefined, liked: like === true, ...(imdbId && { imdbId }) });
        if (again) trackEvent('diary_log_again', userId, { filmId });

        return sendHtml(reply, buildActionSuccessPage({ message: 'Logged to your diary', statusLine: formatDiaryDate(diaryDate), stremioDeepLink }));
      } catch (error) {
        logger.error({ error, userId, filmId }, 'Failed to log diary entry');
        return sendHtml(reply, buildErrorPage('Action failed', 'Could not update Letterboxd. Please try again.'), 500);
      }
    },
  );
}
