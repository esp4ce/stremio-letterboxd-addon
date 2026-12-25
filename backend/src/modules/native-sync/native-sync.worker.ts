import { applyWatchFlag } from '../watched-library/watched-library.service.js';
import { findMemberById, getUserPreferences, type Member } from '../../db/repositories/user.repository.js';
import { findTraktIdentityOfUser } from '../../db/repositories/identity.repository.js';
import {
  claimNextJob,
  deleteJob,
  hasDiaryJob,
  markDone,
  markFailed,
  purgeJobs,
  resetStaleProcessing,
  scheduleRetry,
  scheduleRetryKeepingAttempts,
  type NativeSyncJob,
} from '../../db/repositories/native-sync-job.repository.js';
import { getEntitlementStatus } from '../billing/billing.service.js';
import { createClientForUser, SessionExpiredError } from '../stremio/user-client.service.js';
import { resolveFilmForWrite, ResolverUnavailableError } from './film-resolver.js';
import { UpstreamError } from '../letterboxd/letterboxd.client.js';
import { invalidateUserCatalogs, userRatingCache } from '../../lib/cache.js';
import { trackEvent } from '../../lib/metrics.js';
import { withoutClientLogs } from '../../lib/catalog-client-setup.js';
import { createChildLogger } from '../../lib/logger.js';
import { countFollow, type FollowCount } from '../traktboxd/traktboxd-counts.js';
import { hasDiaryEntryOn } from '../stremio/action/diary-entry.js';
import { noteDiaryEntryWritten } from '../traktboxd/catch-up-run.js';

const logger = createChildLogger('native-sync-worker');

export const TICK_MS = 2000;
const STOP_WAIT_MS = 10_000;
const PURGE_EVERY_MS = 60 * 60 * 1000;
export const RETRY_DELAYS_MS = [60_000, 300_000, 1_800_000];
const ENTITLEMENT_RETRY_MS = 30 * 60 * 1000;
const ENTITLEMENT_GIVE_UP_MS = 24 * 60 * 60 * 1000;
/** How often a Follow viewing that waits for the member to sign in to Letterboxd again is tried. */
const SESSION_RETRY_MS = 60 * 60 * 1000;
/** What a Follow viewing waits with while the member's Letterboxd session is expired. */
export const WAITING_FOR_SESSION = 'session_expired';
/** How long it waits, from the moment it was queued; past that it is given up, and the viewing is left to a Catch-Up. */
export const SESSION_GIVE_UP_MS = 30 * 24 * 60 * 60 * 1000;

class TerminalError extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}
class RetryableError extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

function classify(err: unknown): TerminalError | RetryableError {
  if (err instanceof TerminalError || err instanceof RetryableError) return err;
  if (err instanceof SessionExpiredError) return new TerminalError('token_revoked');
  if (err instanceof ResolverUnavailableError) return new RetryableError('resolver_unavailable');
  if (err instanceof UpstreamError) {
    if (err.status === 401) return new TerminalError('token_revoked');
    if (err.status === 403) return new TerminalError('forbidden');
    // Any other client error will fail the same way again; film_not_found is decided at resolution only.
    if (err.status >= 400 && err.status < 500 && err.status !== 429) return new TerminalError('rejected');
  }
  return new RetryableError('upstream_error');
}

async function runJob(job: NativeSyncJob): Promise<'done' | 'dropped'> {
  const user = findMemberById(job.userId);
  if (!user?.encrypted_refresh_token) return 'dropped';
  // Each source has its own gate: Follow asks for the Trakt Linked Identity, never for the Native
  // Sync preference; both ask for supporter access, below.
  if (job.source === 'follow') {
    if (findTraktIdentityOfUser(user.id) === null) return 'dropped';
  } else if (getUserPreferences(user)?.nativeSync !== true) return 'dropped';

  const entitlement = await getEntitlementStatus(job.userId);
  if (!entitlement.entitled) {
    if (entitlement.trustworthy) return 'dropped';
    throw new RetryableError('entitlement_unavailable');
  }

  if (job.kind === 'watch_flag' && hasDiaryJob(job.userId, job.imdbId, job.localDate)) return 'done';

  // The client library logs each film it looks up, by id and by name, with the member it asks for:
  // a viewing Follow handed over is written with none of it logged, as a Catch-Up is.
  return job.source === 'follow' ? withoutClientLogs(() => writeJob(job, user)) : writeJob(job, user);
}

/** Makes the write of a job whose member may be written for: the film is found, then flagged or logged. */
async function writeJob(job: NativeSyncJob, user: Member): Promise<'done'> {
  const client = await createClientForUser(user);
  let film: { letterboxdFilmId: string } | null;
  try {
    film = await resolveFilmForWrite(client, job.imdbId);
  } catch (err) {
    if (err instanceof UpstreamError && err.status === 404) throw new TerminalError('film_not_found');
    throw err;
  }
  if (!film) throw new TerminalError('film_not_found');
  const filmId = film.letterboxdFilmId;

  if (job.kind === 'watch_flag') {
    const relationship = await client.getFilmRelationship(filmId);
    if (!relationship.watched) await client.updateFilmRelationship(filmId, { watched: true });
    trackEvent('native_sync_flagged', job.userId);
  } else {
    // The member may have logged it by hand, or a previous attempt may have written before failing
    // to report back: never log the same film twice on the same day.
    if (await hasDiaryEntryOn(client, filmId, job.localDate)) return 'done';
    const relationship = await client.getFilmRelationship(filmId);
    await client.createDiaryEntry({ filmId, diaryDate: job.localDate, rewatch: relationship.watched });
    // A Catch-Up run of this member, if one is going, must not write the same Diary Entry after this one.
    noteDiaryEntryWritten(job.userId, filmId, job.localDate);
    trackEvent('native_sync_logged', job.userId);
  }

  applyWatchFlag(job.userId, filmId, { watched: true });
  userRatingCache.delete(`rating:${job.userId}:${filmId}`);
  invalidateUserCatalogs(job.userId);
  return 'done';
}

/**
 * Whose job a line of the log is about. A viewing Follow handed over names no member: what is
 * written for Traktboxd is logged without an account, and counted instead. Any other job is
 * logged with its account, as it ever was.
 */
const logged = (job: NativeSyncJob): { source: 'follow' } | { userId: string } => (job.source === 'follow' ? { source: 'follow' } : { userId: job.userId });

export async function processNextJob(now: Date = new Date()): Promise<'idle' | 'processed'> {
  const job = claimNextJob(now);
  if (!job) return 'idle';
  /** Counts what became of a viewing of Follow's; nothing for any other job. */
  const count = (what: FollowCount) => {
    if (job.source === 'follow') countFollow(what);
  };

  try {
    const outcome = await runJob(job);
    if (outcome === 'dropped') deleteJob(job.id);
    else markDone(job.id);
    count(outcome === 'dropped' ? 'dropped' : 'written');
    logger.info({ ...logged(job), outcome }, 'Native sync job finished');
  } catch (err) {
    const failure = classify(err);
    // A Follow viewing was taken while the session was live: the member is not there to do it again,
    // so it waits for them to sign in to Letterboxd instead of failing.
    if (job.source === 'follow' && failure instanceof TerminalError && failure.reason === 'token_revoked') {
      if (now.getTime() - new Date(job.queuedAt).getTime() > SESSION_GIVE_UP_MS) {
        markFailed(job.id, 'session_expired_given_up');
        trackEvent('native_sync_failed', job.userId, { reason: 'session_expired_given_up' });
        count('failed');
        logger.warn({ ...logged(job), reason: 'session_expired_given_up' }, 'Native sync job failed');
        return 'processed';
      }
      scheduleRetryKeepingAttempts(job.id, new Date(now.getTime() + SESSION_RETRY_MS), WAITING_FOR_SESSION);
      // Said once, when it starts to wait: it is tried every hour for up to 30 days.
      if (job.lastError !== WAITING_FOR_SESSION) {
        count('waiting');
        logger.warn({ ...logged(job), reason: WAITING_FOR_SESSION }, 'Follow viewing waits for the Letterboxd session');
      }
      return 'processed';
    }
    const outage = failure instanceof RetryableError && failure.reason === 'entitlement_unavailable';
    let delay: number | undefined;
    if (failure instanceof RetryableError) {
      if (outage) {
        // A billing outage must not cost a paying member their watch, nor their retry budget: keep trying for a day.
        // Counted from when the job was queued: a Follow viewing may already be days old by then.
        const age = now.getTime() - new Date(job.queuedAt).getTime();
        delay = age <= ENTITLEMENT_GIVE_UP_MS ? ENTITLEMENT_RETRY_MS : undefined;
      } else {
        delay = RETRY_DELAYS_MS[job.attempts - 1];
      }
    }
    if (failure instanceof RetryableError && delay !== undefined) {
      const at = new Date(now.getTime() + delay);
      if (outage) scheduleRetryKeepingAttempts(job.id, at, failure.reason);
      else scheduleRetry(job.id, at, failure.reason);
      count('retried');
      logger.warn({ ...logged(job), reason: failure.reason, attempt: job.attempts }, 'Native sync job will retry');
    } else {
      markFailed(job.id, failure.reason);
      trackEvent('native_sync_failed', job.userId, { reason: failure.reason });
      count('failed');
      logger.warn({ ...logged(job), reason: failure.reason }, 'Native sync job failed');
    }
  }
  return 'processed';
}

/**
 * One job per tick so Native Sync never crowds out catalogue requests.
 * Returns a stop function whose promise settles once any in-flight job has finished.
 */
export function startNativeSyncWorker(): (timeoutMs?: number) => Promise<void> {
  const reset = resetStaleProcessing();
  if (reset > 0) logger.info({ reset }, 'Requeued native sync jobs interrupted by a restart');

  const runPurge = () => {
    const purged = purgeJobs(new Date());
    if (purged > 0) logger.info({ purged }, 'Purged native sync jobs');
  };
  runPurge();

  let inflight: Promise<unknown> | null = null;
  const tick = setInterval(() => {
    if (inflight) return;
    inflight = processNextJob()
      .catch((err) => logger.error({ reason: err instanceof Error ? err.name : 'unknown' }, 'Native sync tick crashed'))
      .finally(() => {
        inflight = null;
      });
  }, TICK_MS);

  const purge = setInterval(runPurge, PURGE_EVERY_MS);

  return async (timeoutMs = STOP_WAIT_MS) => {
    clearInterval(tick);
    clearInterval(purge);
    if (!inflight) return;
    let timer: NodeJS.Timeout | undefined;
    const bound = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
      timer.unref();
    });
    try {
      await Promise.race([inflight, bound]);
    } finally {
      clearTimeout(timer);
    }
  };
}
