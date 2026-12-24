import { applyWatchFlag } from '../../watched-library/watched-library.service.js';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { findMemberById, getUserPreferences } from '../../../db/repositories/user.repository.js';
import { createCache, invalidateUserCatalogs, userRatingCache } from '../../../lib/cache.js';
import { verifyAction } from '../../../lib/action-sign.js';
import { createChildLogger } from '../../../lib/logger.js';
import { trackEvent } from '../../../lib/metrics.js';
import { polarConfig } from '../../../config/index.js';
import { getEntitlementStatus } from '../../billing/billing.service.js';
import { localDateIn } from '../../native-sync/job-rules.js';
import { formatDiaryDate } from '../catalog.service.js';
import { createClientForUser, SessionExpiredError } from '../user-client.service.js';
import { findDiaryEntryOn } from './diary-entry.js';
import { noteDiaryEntryWritten } from '../../traktboxd/catch-up-run.js';
import {
  sendHtml,
  buildErrorPage,
  buildActionSuccessPage,
  buildDiaryLogPage,
  buildDiaryLockedPage,
  buildDiaryDuplicatePage,
  buildNoticePage,
} from './action-html.js';

const logger = createChildLogger('diary-action');

const IMDB_REGEX = /^tt\d{1,10}$/;
/** 0.5 to 5 in half steps, or none */
const RATING_REGEX = /^(none|0\.5|[1-4](\.5)?|5)$/;
const FLAG_REGEX = /^[01]$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** Each link carries a token that never expires: cap what one member's links can write in a day. */
export const MAX_DIARY_ACTIONS_PER_DAY = 10;

// In-process guards, keyed by member, film and local day. They cover what the diary check cannot:
// two submits racing each other, and a diary list that does not show a fresh entry yet.
const writesInFlight = new Set<string>();
/** What today's entry for a film carries, as far as Stremboxd knows. */
interface KnownEntry {
  entryId: string;
  rating?: number;
  like: boolean;
}
const recentWrites = createCache<KnownEntry>({ maxSize: 10_000, ttl: 10 * 60 * 1000 });

/** What a submit adds to today's entry: a rating that differs, a like it lacks. Nothing is ever removed. */
function additionsTo(entry: KnownEntry, rating: number | undefined, like: true | undefined): { rating?: number; like?: true } | null {
  const addsRating = rating !== undefined && rating !== entry.rating;
  const addsLike = like === true && !entry.like;
  if (!addsRating && !addsLike) return null;
  return { ...(addsRating && { rating }), ...(addsLike && { like }) };
}
const writesToday = createCache<number>({ maxSize: 10_000, ttl: 26 * 60 * 60 * 1000 });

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

/**
 * Supporter access is checked on every click. When billing cannot answer and nothing is known yet,
 * the member is asked to retry: a Supporter must never see the offer because billing is down.
 * Returns true when a page was sent: the handler must then return `reply`. After an await, an async
 * handler that resolves to undefined lets the gzip encoder send an empty body.
 */
async function sendLockedUnlessSupporter(reply: FastifyReply, userId: string, filmId: string, stremioDeepLink: string | null): Promise<boolean> {
  const { entitled, trustworthy } = await getEntitlementStatus(userId);
  if (entitled) return false;
  if (!trustworthy) {
    sendHtml(reply, buildNoticePage('Could not check your access', 'Please try again in a minute.', { label: 'Try again', reload: true }), 503);
    return true;
  }
  trackEvent('diary_locked_click', userId, { filmId });
  sendHtml(reply, buildDiaryLockedPage({ pricingUrl: new URL('/#supporter', polarConfig.frontendUrl).toString(), stremioDeepLink }));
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
      if (!findMemberById(userId)) return sendHtml(reply, buildErrorPage('User not found', 'Please re-install the addon.'), 404);

      const { imdbId, stremioDeepLink } = deepLinkFor(request.query.imdb);
      if (await sendLockedUnlessSupporter(reply, userId, filmId, stremioDeepLink)) return reply;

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

      const user = findMemberById(userId);
      if (!user) return sendHtml(reply, buildErrorPage('User not found', 'Please re-install the addon.'), 404);

      if (!ratingParam || !RATING_REGEX.test(ratingParam) || !likeParam || !FLAG_REGEX.test(likeParam) || !FLAG_REGEX.test(againParam)) {
        return sendHtml(reply, buildErrorPage('Invalid request'), 400);
      }
      const rating = ratingParam === 'none' ? undefined : Number(ratingParam);
      const like = likeParam === '1' ? true : undefined;
      const again = againParam === '1';

      const { imdbId, stremioDeepLink } = deepLinkFor(request.query.imdb);
      if (await sendLockedUnlessSupporter(reply, userId, filmId, stremioDeepLink)) return reply;

      const diaryDate = localDateIn(new Date(), getUserPreferences(user)?.timezone);
      const writeKey = `${userId}:${filmId}:${diaryDate}`;
      const dayKey = `${userId}:${diaryDate}`;

      const sendDuplicate = () => {
        trackEvent('diary_duplicate_shown', userId, { filmId });
        const filmName = request.query.name || 'This film';
        const logAgainUrl = `/action/${userId}/diary/${filmId}/submit?rating=${ratingParam}&like=${likeParam}&again=1&imdb=${imdbId ?? ''}&name=${encodeURIComponent(filmName)}&tok=${tok}`;
        return sendHtml(reply, buildDiaryDuplicatePage({ filmName, logAgainUrl, stremioDeepLink }));
      };

      // Checked and claimed before the first await, so a racing submit always sees the claim.
      const justWritten = again ? undefined : recentWrites.get(writeKey);
      if (writesInFlight.has(writeKey) || (justWritten && !additionsTo(justWritten, rating, like))) return sendDuplicate();
      // The cap counts new entries: a rating added to the entry just written is not one.
      if (!justWritten && (writesToday.get(dayKey) ?? 0) >= MAX_DIARY_ACTIONS_PER_DAY) {
        return sendHtml(reply, buildErrorPage('Daily limit reached', `Stremio can add up to ${MAX_DIARY_ACTIONS_PER_DAY} diary entries a day.`), 429);
      }
      writesInFlight.add(writeKey);

      try {
        const client = await createClientForUser(user);

        if (!again) {
          // Today's entry, written a moment ago from Stremio or found in the diary (logged automatically, or on Letterboxd).
          const found = justWritten ? undefined : await findDiaryEntryOn(client, filmId, diaryDate);
          const existing = justWritten ?? (found && { entryId: found.id, rating: found.rating, like: found.like === true });
          if (existing) {
            const additions = additionsTo(existing, rating, like);
            if (!additions) return sendDuplicate();
            await client.updateDiaryEntry(existing.entryId, additions);
            applyWatchFlag(userId, filmId, { watched: true, ...(additions.rating !== undefined && { rating: additions.rating }) });
            recentWrites.set(writeKey, { entryId: existing.entryId, rating: additions.rating ?? existing.rating, like: existing.like || additions.like === true });
            userRatingCache.delete(`rating:${userId}:${filmId}`);
            invalidateUserCatalogs(userId);
            trackEvent('diary_entry_updated', userId, { filmId, rated: additions.rating !== undefined, liked: additions.like === true, ...(imdbId && { imdbId }) });
            return reply.redirect(`/action/${userId}/diary/${filmId}/done?date=${diaryDate}&updated=1&imdb=${imdbId ?? ''}&tok=${tok}`, 303);
          }
        }

        const relationship = await client.getFilmRelationship(filmId);
        const created = await client.createDiaryEntry({
          filmId,
          diaryDate,
          rewatch: relationship.watched,
          ...(rating !== undefined && { rating }),
          ...(like !== undefined && { like }),
        });

        applyWatchFlag(userId, filmId, { watched: true, ...(rating !== undefined && { rating }) });
        // A Catch-Up being written for this member knows of this entry without reading their diary again.
        noteDiaryEntryWritten(userId, filmId, diaryDate);
        recentWrites.set(writeKey, { entryId: created.id, rating, like: like === true });
        writesToday.set(dayKey, (writesToday.get(dayKey) ?? 0) + 1);
        userRatingCache.delete(`rating:${userId}:${filmId}`);
        invalidateUserCatalogs(userId);
        trackEvent('action_diary', userId, { filmId, rated: rating !== undefined, liked: like === true, ...(imdbId && { imdbId }) });
        if (again) trackEvent('diary_log_again', userId, { filmId });

        // Post/redirect/get: reloading or restoring the page the member lands on never writes again.
        return reply.redirect(`/action/${userId}/diary/${filmId}/done?date=${diaryDate}&imdb=${imdbId ?? ''}&tok=${tok}`, 303);
      } catch (error) {
        if (error instanceof SessionExpiredError) {
          const configureUrl = new URL('/configure', polarConfig.frontendUrl);
          return sendHtml(reply, buildNoticePage('Sign in again', 'Your Letterboxd session has expired. Sign in to Stremboxd again to keep logging from Stremio.', { label: 'Sign in', href: configureUrl.toString() }), 401);
        }
        logger.error({ err: error, userId, filmId }, 'Failed to log diary entry');
        return sendHtml(reply, buildErrorPage('Action failed', 'Could not update Letterboxd. Please try again.'), 500);
      } finally {
        writesInFlight.delete(writeKey);
      }
    },
  );

  app.get<{ Params: DiaryParams; Querystring: { date?: string; updated?: string; imdb?: string; tok?: string } }>(
    '/action/:userId/diary/:filmId/done',
    routeConfig,
    async (request, reply) => {
      const { userId, filmId } = request.params;
      const { tok, date, updated } = request.query;
      if (!tok || !verifyAction(userId, filmId, 'diary', tok)) return sendHtml(reply, buildErrorPage('Forbidden'), 403);
      if (!date || !DATE_REGEX.test(date)) return sendHtml(reply, buildErrorPage('Invalid request'), 400);
      const { stremioDeepLink } = deepLinkFor(request.query.imdb);
      return sendHtml(reply, buildActionSuccessPage({ message: updated === '1' ? 'Diary entry updated' : 'Logged to your diary', statusLine: formatDiaryDate(date), stremioDeepLink }));
    },
  );
}
