import { findMemberById, holdsLetterboxd, type Member } from '../../db/repositories/user.repository.js';
import { findTraktIdentityOfUser } from '../../db/repositories/identity.repository.js';
import {
  claimNextTraktRating,
  noteTraktRatingSent,
  noteTraktRatingWritten,
  retryTraktRating,
  settleTraktRating,
  type TraktRatingDue,
} from '../../db/repositories/traktboxd-rating.repository.js';
import { getEntitlementStatus } from '../billing/billing.service.js';
import { createClientForUser } from '../stremio/user-client.service.js';
import { resolveFilmForWrite } from '../native-sync/film-resolver.js';
import { classify, ENTITLEMENT_GIVE_UP_MS, ENTITLEMENT_RETRY_MS, RETRY_DELAYS_MS, RetryableError, SESSION_GIVE_UP_MS, SESSION_RETRY_MS, TerminalError, WAITING_FOR_SESSION } from '../native-sync/write-failures.js';
import { UpstreamError } from '../letterboxd/letterboxd.client.js';
import { applyWatchFlag } from '../watched-library/watched-library.service.js';
import { invalidateUserCatalogs, userRatingCache } from '../../lib/cache.js';
import { withoutClientLogs } from '../../lib/catalog-client-setup.js';
import { createChildLogger } from '../../lib/logger.js';
import { countFollow } from './traktboxd-counts.js';

const logger = createChildLogger('traktboxd-ratings');

/** A Trakt rating, 1 to 10, as the Rating it is written as: halved, to stars. */
const stars = (traktRating: number): number => traktRating / 2;

/**
 * What became of a Trakt rating: `written` as a Rating; `left`, the Rating the film holds being
 * the member's own, or already the one asked for; `dropped`, the member being no longer written for.
 */
type Outcome = 'written' | 'left' | 'dropped';

/**
 * Writes one Trakt rating as a Rating, decided at the moment of writing from what Letterboxd holds:
 * - no Rating, and none was ever written from Trakt for the film: it is written;
 * - the Rating written from Trakt, still there: it is replaced by the new one;
 * - any other Rating, or none where one had been written: it is the member's own doing, and is left.
 */
async function writeRating(rating: TraktRatingDue): Promise<Outcome> {
  const user = findMemberById(rating.userId);
  if (!user?.encrypted_refresh_token || findTraktIdentityOfUser(user.id) === null) return 'dropped';
  const entitlement = await getEntitlementStatus(rating.userId);
  if (!entitlement.entitled) {
    if (entitlement.trustworthy) return 'dropped';
    throw new RetryableError('entitlement_unavailable');
  }

  const client = await createClientForUser(user);
  let film: { letterboxdFilmId: string } | null;
  try {
    film = await resolveFilmForWrite(client, rating.imdbId);
  } catch (err) {
    if (err instanceof UpstreamError && err.status === 404) throw new TerminalError('film_not_found');
    throw err;
  }
  if (!film) throw new TerminalError('film_not_found');
  const filmId = film.letterboxdFilmId;

  const held = (await client.getFilmRelationship(filmId)).rating;
  let written = rating.written;
  // An earlier attempt sent a value and never heard back: found there, it was written.
  if (rating.writing !== null && held === stars(rating.writing)) {
    written = rating.writing;
    noteTraktRatingWritten(rating.userId, rating.imdbId, written);
    mirror(user, filmId, written);
    if (written === rating.wanted) return 'written';
  }
  const ours = written !== null && held === stars(written);
  if (ours ? written === rating.wanted : held !== undefined || written !== null) return 'left';

  noteTraktRatingSent(rating.userId, rating.imdbId, rating.wanted);
  await client.updateFilmRelationship(filmId, { rating: stars(rating.wanted) });
  noteTraktRatingWritten(rating.userId, rating.imdbId, rating.wanted);
  mirror(user, filmId, rating.wanted);
  return 'written';
}

/**
 * Has what is shown of the film follow the write: Letterboxd marks a film watched when it is
 * rated. Nothing is stored for a member who unlinked that Letterboxd account while it was written.
 */
function mirror(user: Member, filmId: string, traktRating: number): void {
  if (holdsLetterboxd(user.id, user.letterboxd_id)) applyWatchFlag(user.id, filmId, { watched: true, rating: stars(traktRating) });
  userRatingCache.delete(`rating:${user.id}:${filmId}`);
  invalidateUserCatalogs(user.id);
}

/**
 * Writes the next Trakt rating that waits, if one does. Logged with no member and no film, and
 * counted: nothing of a Trakt account's activity is logged by account.
 */
export async function processNextRating(now: Date = new Date()): Promise<'idle' | 'processed'> {
  const rating = claimNextTraktRating(now);
  if (!rating) return 'idle';
  const giveUp = (reason: string) => {
    settleTraktRating(rating.userId, rating.imdbId, rating.wanted);
    countFollow('ratingsFailed');
    logger.warn({ reason }, 'Trakt rating given up');
  };
  const age = now.getTime() - new Date(rating.queuedAt).getTime();

  try {
    const outcome = await withoutClientLogs(() => writeRating(rating));
    if (outcome !== 'written') settleTraktRating(rating.userId, rating.imdbId, rating.wanted);
    countFollow(outcome === 'written' ? 'ratingsWritten' : outcome === 'left' ? 'ratingsLeft' : 'ratingsDropped');
    logger.info({ outcome }, 'Trakt rating dealt with');
  } catch (err) {
    const failure = classify(err);
    if (failure instanceof TerminalError && failure.reason === 'token_revoked') {
      // It waits for the member to sign in to Letterboxd again, as a Follow viewing does.
      if (age > SESSION_GIVE_UP_MS) giveUp('session_expired_given_up');
      else retryTraktRating(rating.userId, rating.imdbId, new Date(now.getTime() + SESSION_RETRY_MS), WAITING_FOR_SESSION, true);
      return 'processed';
    }
    if (failure instanceof TerminalError) {
      giveUp(failure.reason);
      return 'processed';
    }
    // A billing outage costs the rating none of its tries: it is tried for a day.
    const outage = failure.reason === 'entitlement_unavailable';
    const delay = outage ? (age <= ENTITLEMENT_GIVE_UP_MS ? ENTITLEMENT_RETRY_MS : undefined) : RETRY_DELAYS_MS[rating.attempts - 1];
    if (delay === undefined) giveUp(failure.reason);
    else {
      retryTraktRating(rating.userId, rating.imdbId, new Date(now.getTime() + delay), failure.reason, outage);
      logger.warn({ reason: failure.reason, attempt: rating.attempts }, 'Trakt rating will be tried again');
    }
  }
  return 'processed';
}
