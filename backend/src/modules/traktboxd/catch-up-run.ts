import {
  catchUpWriteStillQueued,
  dropCatchUpRatings,
  findCatchUpRun,
  findNextCatchUpRunDue,
  finishCatchUpRun,
  hasCatchUpRunGoing,
  holdCatchUpPlan,
  holdCatchUpRun,
  markCatchUpTurn,
  markCatchUpWriteSent,
  nextCatchUpWrite,
  releaseCatchUpRun,
  settleCatchUpWrite,
  stopCatchUpRun,
  wakeCatchUpRun,
  type CatchUpRun,
  type PlannedWrite,
  type QueuedWrite,
  type WriteOutcome,
} from '../../db/repositories/traktboxd-catch-up.repository.js';
import { getDb } from '../../db/index.js';
import { findTraktIdentityOfUser } from '../../db/repositories/identity.repository.js';
import { diaryEntryOnItsWay, followStillReaches, holdViewingForCatchUp, releaseViewingHeldForCatchUp, viewingInQueue } from '../../db/repositories/native-sync-job.repository.js';
import { clearTraktRatingSent, findTraktRating, noteCatchUpRatingSent, noteCatchUpRatingWritten, queueTraktRatings } from '../../db/repositories/traktboxd-rating.repository.js';
import { findMemberById, type Member } from '../../db/repositories/user.repository.js';
import { invalidateUserCatalogs, userRatingCache } from '../../lib/cache.js';
import { withoutClientLogs } from '../../lib/catalog-client-setup.js';
import { NoFreeSlotError, optionalUpstream, upstreamIsFree } from '../../lib/retry.js';
import { createChildLogger } from '../../lib/logger.js';
import { getEntitlementStatus } from '../billing/billing.service.js';
import { UpstreamError } from '../letterboxd/letterboxd.client.js';
import { resolveFilmForWrite, ResolverUnavailableError } from '../native-sync/film-resolver.js';
import { SAME_VIEWING_MS } from '../native-sync/job-rules.js';
import { createClientForUser, SessionExpiredError } from '../stremio/user-client.service.js';
import { applyWatchFlag } from '../watched-library/watched-library.service.js';
import { catchUpIsOpen, catchUpReopenedAt, forgetCatchUpOpening } from './catch-up-opening.js';
import { catchUpReadingServed, catchUpReadingServes, forgetCatchUpReadingsOf } from './catch-up-reading.js';
import { countCatchUp } from './traktboxd-counts.js';
import { letterboxdWriteNotWorthTrying } from './letterboxd-session.js';
import { decideRating, stars } from './rating-decision.js';
import { mirror as mirrorRating } from './rating-writer.js';

const logger = createChildLogger('traktboxd-catch-up-run');

/**
 * A Catch-Up run: the plan a member approved on the Traktboxd site, held here in a queue and
 * written by the background worker on the turns it shares with the Full Loads, so that it never
 * passes ahead of a member's requests. Its Ratings, when it holds some, come after its last Diary
 * Entry and Watch Flag, and are writes of the run like the others. The queue is the only place its films are held, a write
 * leaves it as it is dealt with, and what stays of a run once it has ended is its tally.
 */

/** Where a member's run stands, as the Traktboxd service is told: counts and dates, never a film. */
export type CatchUpRunTold =
  | { status: 'none' }
  | {
      status: CatchUpRun['status'];
      runId: string;
      handedAt: string;
      endedAt?: string;
      /** How many writes the plan held, of each kind. */
      diaryEntries: number;
      watchFlags: number;
      /** Told of a plan that held Ratings, and of no other. */
      ratings?: number;
      written: { diaryEntries: number; watchFlags: number; ratings?: number };
      /** Already there when their turn came; for a Rating, also one left as the member's own, or to a rating set later on Trakt. */
      skipped: number;
      /** Could not be written, for a reason of the film's own. */
      failed: number;
      /** Left unwritten when the run was stopped. */
      dropped: number;
      /** What a run still going waits for, and since when; absent while it is being written. */
      waiting?: { for: CatchUpWait; since: string };
      /** Why it was stopped, when it was. */
      endedFor?: string;
    };

/**
 * What a run waits for. None of them costs it a write: its queue stays as it is.
 * - `peak`: upstream asked to be left alone, or members' requests took every slot;
 * - `letterboxd-unavailable`: upstream failed, or could not be reached;
 * - `letterboxd-session`: the member has to sign in to Letterboxd again;
 * - `supporter-unconfirmed`: billing could not say whether they are a Supporter;
 * - `viewing-queued`: Follow or Native Sync has the viewing of its next write queued, and has yet to write it; or, for a Rating, a Diary Entry of its film;
 * - `repeated-failures`: its last writes failed one after another, as they do when the trouble is not the films'.
 */
export type CatchUpWait = 'peak' | 'letterboxd-unavailable' | 'letterboxd-session' | 'supporter-unconfirmed' | 'viewing-queued' | 'repeated-failures';

function told(run: CatchUpRun): CatchUpRunTold {
  return {
    status: run.status,
    runId: run.runId,
    handedAt: run.handedAt,
    ...(run.endedAt !== null && { endedAt: run.endedAt }),
    diaryEntries: run.diaryEntries,
    watchFlags: run.watchFlags,
    ...(run.ratings > 0 && { ratings: run.ratings }),
    written: { diaryEntries: run.writtenDiaryEntries, watchFlags: run.writtenWatchFlags, ...(run.ratings > 0 && { ratings: run.writtenRatings }) },
    skipped: run.skipped,
    failed: run.failed,
    dropped: run.dropped,
    ...(run.status === 'running' && run.waitingFor !== null && run.waitingSince !== null && { waiting: { for: run.waitingFor as CatchUpWait, since: run.waitingSince } }),
    ...(run.endedFor !== null && { endedFor: run.endedFor }),
  };
}

/** Where the member's last run stands. */
export function catchUpRunState(userId: string): CatchUpRunTold {
  const run = findCatchUpRun(userId);
  return run ? told(run) : { status: 'none' };
}

/** The id of the member's run when one is still going, and null otherwise: what they may stop. */
export function catchUpRunGoing(userId: string): string | null {
  const run = findCatchUpRun(userId);
  return run?.status === 'running' ? run.runId : null;
}

/** Where the run of this very plan stands, when the member's last run is that one; null otherwise. */
export function heldCatchUpPlan(userId: string, runId: string): CatchUpRunTold | null {
  const run = findCatchUpRun(userId);
  return run?.runId === runId ? told(run) : null;
}

/** False once a look found no run going: the worker's turn then costs nothing until a plan is handed over. */
let runsMayBeGoing = true;

/**
 * Takes the plan a member approved, whole or not at all, named by the id of the preview they were
 * shown, for the Letterboxd account they hold at that moment, and only when that account is the
 * one the preview was read from: the token of that reading says so. Handing the same one again
 * changes nothing.
 */
export function takeCatchUpPlan(
  userId: string,
  runId: string,
  writes: PlannedWrite[],
  readingToken: string,
): { status: 'accepted' | 'already-held'; run: CatchUpRunTold } | { status: 'refused'; reason: 'run-held' | 'reading-outdated' | 'no-trakt-identity' } {
  // Who the member is now, asked as the plan is held and not before: they may have unlinked Trakt,
  // or their Letterboxd account may have changed, while billing was being asked. A plan that
  // arrives as its member unlinks Trakt is never held: no run is left here that nobody knows of.
  const outcome = holdCatchUpPlan(userId, runId, writes, new Date().toISOString(), () => {
    if (findTraktIdentityOfUser(userId) === null) return { refused: 'unlinked' };
    const member = findMemberById(userId);
    return member && catchUpReadingServes(userId, member.letterboxd_id, readingToken) ? { letterboxdId: member.letterboxd_id } : { refused: 'outdated' };
  });
  if (outcome === 'another') return { status: 'refused', reason: 'run-held' };
  if (outcome === 'outdated') return { status: 'refused', reason: 'reading-outdated' };
  if (outcome === 'unlinked') return { status: 'refused', reason: 'no-trakt-identity' };
  runsMayBeGoing = true;
  if (outcome === 'accepted') {
    // What is written from here on changes the diary that was read: that reading takes no other plan.
    catchUpReadingServed(userId);
    // Counts only: no account, no film.
    countCatchUp('plansHeld');
    logger.info({ writes: writes.length }, 'Catch-Up plan held');
  }
  return { status: outcome === 'held' ? 'already-held' : 'accepted', run: catchUpRunState(userId) };
}

type MemberClient = Awaited<ReturnType<typeof createClientForUser>>;

/** How a run is paced. Held in one place so that a test can shorten a wait. */
export const catchUpRunPace = {
  /**
   * How long a turn of the worker may go on writing, while nobody else calls upstream: under the
   * five seconds between two turns, so that a turn never runs into the next.
   */
  turnMs: 4_000,
  /** How long a run is left alone after upstream failed, asked to be left alone, or had no slot for it. */
  pauseMs: 60_000,
  /** How often a run that waits for the member to sign in to Letterboxd again is tried again. */
  memberRetryMs: 60 * 60_000,
  /** How often billing is asked again when it could not say whether the member is a Supporter. */
  billingRetryMs: 5 * 60_000,
  /** How many writes may fail in a row before the run pauses, and for how long it then does before each next write, until one lands. */
  failuresInARow: 3,
  failuresPauseMs: 60 * 60_000,
  /** How long a run may go without writing anything, whatever it waits for, before it is stopped. */
  giveUpMs: 30 * 24 * 60 * 60_000,
  /** How long a stop the member asks for waits for a write of theirs that is on its way, so that the tally counts it. */
  stopWaitMs: 10_000,
  /** How old what was read of the member's diary may be when a Diary Entry is checked against it, counted from the moment it was whole; and how long a reading under way may go without a page before it is started over. */
  diaryMaxAgeMs: 60 * 60_000,
};

// ── The member's diary, as read for a run ───────────────────────────

const PAGE_SIZE = 100;

/**
 * What a member's diary holds, read afresh for their run: a Diary Entry already there is never
 * written again, whether the member logged it since the preview, Follow or Native Sync wrote it,
 * or an earlier try of this run did and lost the answer. In memory only, and dropped with the run.
 */
interface DiaryRead {
  /** The days of the member's Diary Entries, by film as Letterboxd names it. */
  days: Map<string, Set<string>>;
  /** The next page to read; undefined at its top. */
  cursor: string | undefined;
  /** When it was whole; null while it is still being read. Its age is counted from there. */
  completedAt: number | null;
  /** When this read began: nothing logged before that moment is missing from it once complete. */
  startedAt: number;
  /** When a page of it was last read, or when it began: one still under way ages from there. */
  lastPageAt: number;
}

/** A write that got no answer is looked for in a diary read after it was sent: an earlier reading cannot serve it. */
const beganBeforeSent = (diary: DiaryRead, queued: QueuedWrite) => queued.writingSince !== null && diary.startedAt <= Date.parse(queued.writingSince);
/**
 * A reading that cannot be trusted any more for its age. Once whole, it was whole too long ago.
 * Still under way, no page of it came for that long: the pages it holds may have changed since,
 * and it is started over. One whose pages keep coming is read through, however long it takes.
 */
const tooOld = (diary: DiaryRead) => Date.now() - (diary.completedAt ?? diary.lastPageAt) >= catchUpRunPace.diaryMaxAgeMs;

const diaries = new Map<string, DiaryRead>();

const dayOf = (diary: DiaryRead, filmId: string) => {
  const days = diary.days.get(filmId) ?? new Set<string>();
  diary.days.set(filmId, days);
  return days;
};

/**
 * Tells the run of a member, if one is being written, of a Diary Entry written to their diary by
 * another writer of this backend: the run then knows of it without reading their diary again.
 */
export function noteDiaryEntryWritten(userId: string, filmId: string, diaryDate: string): void {
  const diary = diaries.get(userId);
  if (diary) dayOf(diary, filmId).add(diaryDate);
}

/** What was read of the member's diary, when it is whole and recent enough to check this write against; null otherwise. */
function diaryFor(userId: string, queued: QueuedWrite): DiaryRead | null {
  const diary = diaries.get(userId);
  if (!diary || diary.completedAt === null || tooOld(diary) || beganBeforeSent(diary, queued)) return null;
  return diary;
}

/**
 * Whether this very run is still going. Asked again after every wait: it may be stopped at any
 * moment, by its member, or as they unlink Trakt or Letterboxd, and nothing of the member is read
 * or kept for a run that has ended.
 */
function stillGoing(run: CatchUpRun): boolean {
  const now = findCatchUpRun(run.userId);
  return now?.runId === run.runId && now.status === 'running';
}

/**
 * Reads one page of the member's diary, starting over when what was read cannot serve this write.
 * Called for a run seen to be still going, with no wait in between: a reading begun for a run
 * that has ended would stay in memory with nothing to drop it. A page that comes back once the
 * run has ended fills a reading its end already dropped, and is kept nowhere.
 */
async function readDiaryPage(userId: string, queued: QueuedWrite, client: MemberClient): Promise<void> {
  let diary = diaries.get(userId);
  // A reading under way goes on from where it is, however long it has taken as a whole: started
  // over for the time since it began, one that takes more than the hour would never end.
  if (!diary || tooOld(diary) || beganBeforeSent(diary, queued)) {
    const now = Date.now();
    diary = { days: new Map(), cursor: undefined, completedAt: null, startedAt: now, lastPageAt: now };
    diaries.set(userId, diary);
  }
  const page = await client.getMemberLogEntries({ perPage: PAGE_SIZE, ...(diary.cursor !== undefined && { cursor: diary.cursor }) });
  for (const entry of page.items) if (entry.diaryDetails?.diaryDate) dayOf(diary, entry.film.id).add(entry.diaryDetails.diaryDate);
  diary.cursor = page.cursor || undefined;
  diary.lastPageAt = Date.now();
  if (diary.cursor === undefined) diary.completedAt = diary.lastPageAt;
}

// ── One write ───────────────────────────────────────────────────────

/** The run was stopped while one of its writes was being prepared: nothing more is read for it, that write is not sent, and nothing is held against anything. */
class RunNoLongerGoing extends Error {}
/** A failure that is the film's own: this write is counted as failed and the rest goes on. */
class FilmFailure extends Error {}
/** The member's diary could not be read: no write is held against that. */
class DiaryReadFailure extends Error {}

/**
 * Whether a write that failed this way was certainly not made: refused before it was sent, or
 * answered with a refusal. Anything else (no answer, a server error) may have been made.
 */
const certainlyNotMade = (err: unknown): boolean =>
  err instanceof NoFreeSlotError || err instanceof SessionExpiredError || (err instanceof UpstreamError && err.status >= 400 && err.status < 500);

/** The film a write is about, on Letterboxd. A film it does not have fails that write only. */
async function filmOf(client: MemberClient, queued: QueuedWrite): Promise<string> {
  const film = await resolveFilmForWrite(client, queued.imdbId);
  if (!film) throw new FilmFailure();
  return film.letterboxdFilmId;
}

/**
 * What Follow or Native Sync made of the same viewing: a viewing is written once. `written`: one
 * of them wrote it. `queued`: one of them has yet to, and nobody knows whether it will: the
 * Catch-Up waits for that job to settle, and writes the viewing itself if it is dropped or fails.
 */
function sameViewing(userId: string, queued: QueuedWrite): 'none' | 'queued' | 'written' {
  if (queued.localDate === null || queued.watchedAt === null) return 'none';
  // The same film on the same local day; or, from Stremio, within the hours that make it one
  // viewing even when it passed midnight.
  const watched = Date.parse(queued.watchedAt);
  return viewingInQueue(userId, queued.imdbId, queued.localDate, new Date(watched - SAME_VIEWING_MS).toISOString(), new Date(watched + SAME_VIEWING_MS).toISOString());
}

/**
 * Writes one Diary Entry of the plan, unless it is already there. 'read' when the turn went to
 * reading a page of the member's diary instead: the write waits for that read to be whole.
 * 'queued' when Follow or Native Sync has yet to write the same viewing: the write waits for that.
 */
async function writeDiaryEntry(client: MemberClient, user: Member, run: CatchUpRun, queued: QueuedWrite): Promise<WriteOutcome | 'read' | 'queued'> {
  const localDate = queued.localDate ?? '';
  const sentBefore = queued.writingSince !== null;
  // A write sent before holds the viewing's place: no job can have been queued for it since.
  const elsewhere = sentBefore ? 'none' : sameViewing(user.id, queued);
  if (elsewhere === 'written') return 'skipped';
  if (elsewhere === 'queued') return 'queued';
  if (!diaryFor(user.id, queued)) {
    try {
      await readDiaryPage(user.id, queued, client);
    } catch (err) {
      // Whatever a read of the member's diary is answered, it says nothing of the film.
      throw classify(err) === 'film' ? new DiaryReadFailure() : err;
    }
    return 'read';
  }
  const filmId = await filmOf(client, queued);

  // From here to the moment it is sent, nothing waits: no other writer of this backend can queue
  // or write the same viewing in between.
  const diary = diaryFor(user.id, queued);
  if (!diary) return 'read';
  // Already there. When an earlier try of this very write got no answer, it is that try's: written.
  if (diary.days.get(filmId)?.has(localDate)) return sentBefore ? 'written' : 'skipped';
  const meanwhile = sentBefore ? 'none' : sameViewing(user.id, queued);
  if (meanwhile === 'written') return 'skipped';
  if (meanwhile === 'queued') return 'queued';
  // A viewing Follow can still hand over holds its place in the Native Sync queue from the moment
  // it is sent, so that the same viewing cannot be queued there, and for as long as Follow can
  // hand that day over: whether it is being written, was sent and got no answer, or is written. A
  // day Follow no longer reaches holds nothing, and nothing of it is kept anywhere.
  const now = new Date().toISOString();
  const place = { userId: user.id, imdbId: queued.imdbId, localDate, occurredAt: queued.watchedAt ?? now, queuedAt: now };
  // The mark and the place, both or neither. And nothing of a run that was stopped while its film
  // was being looked up: its write is not sent.
  const going = getDb().transaction(() => {
    if (!markCatchUpWriteSent(run, queued.position, now)) return false;
    if (followStillReaches(localDate)) holdViewingForCatchUp(place);
    return true;
  })();
  if (!going) throw new RunNoLongerGoing();
  try {
    // The Rewatch mark is the plan's: what the member approved, never worked out again here.
    await client.createDiaryEntry({ filmId, diaryDate: localDate, rewatch: queued.rewatch });
  } catch (err) {
    if (certainlyNotMade(err)) {
      // Back to what it was before this try. A write never sent before holds no place any more:
      // whoever hands the viewing over meanwhile has it queued, and this one then waits for that.
      getDb().transaction(() => {
        markCatchUpWriteSent(run, queued.position, queued.writingSince);
        if (!sentBefore) releaseViewingHeldForCatchUp(user.id, queued.imdbId, localDate);
      })();
    } else {
      // It may have been made: the member's diary is read again before it is sent again.
      diaries.delete(user.id);
    }
    throw err;
  }
  dayOf(diary, filmId).add(localDate);
  mirrorWatched(user.id, filmId);
  return 'written';
}

/** Sets one Watch Flag of the plan, unless the film already carries it. */
async function writeWatchFlag(client: MemberClient, user: Member, run: CatchUpRun, queued: QueuedWrite): Promise<WriteOutcome> {
  const filmId = await filmOf(client, queued);
  // The film was looked up: the run may have been stopped meanwhile.
  if (!stillGoing(run)) throw new RunNoLongerGoing();
  const relationship = await client.getFilmRelationship(filmId);
  // Already there. When an earlier try of this very write got no answer, it is that try's: written.
  if (relationship.watched) return queued.writingSince !== null ? 'written' : 'skipped';
  if (!markCatchUpWriteSent(run, queued.position, new Date().toISOString())) throw new RunNoLongerGoing();
  try {
    await client.updateFilmRelationship(filmId, { watched: true });
  } catch (err) {
    if (certainlyNotMade(err)) markCatchUpWriteSent(run, queued.position, queued.writingSince);
    throw err;
  }
  mirrorWatched(user.id, filmId);
  return 'written';
}

/**
 * Writes one Rating of the plan, decided at that moment as a rating Follow hands over is: never
 * over a Rating of the member's own, never where they removed one written from Trakt. 'queued'
 * when a Diary Entry of the film has yet to be written by Follow or Native Sync: setting a Rating
 * marks the film watched, and that entry would then be taken for a Rewatch.
 */
async function writePlannedRating(client: MemberClient, user: Member, run: CatchUpRun, queued: QueuedWrite): Promise<WriteOutcome | 'queued'> {
  const wanted = queued.rating ?? 0;
  const ratedAt = queued.ratedAt ?? '';
  const sentBefore = queued.writingSince !== null;
  if (diaryEntryOnItsWay(user.id, queued.imdbId)) return 'queued';
  const filmId = await filmOf(client, queued);
  // The film was looked up: the run may have been stopped meanwhile.
  if (!stillGoing(run)) throw new RunNoLongerGoing();
  const held = (await client.getFilmRelationship(filmId)).rating;

  // From here to the moment it is sent, nothing waits: what is kept of the film's Rating cannot
  // change in between.
  if (diaryEntryOnItsWay(user.id, queued.imdbId)) return 'queued';
  const known = findTraktRating(user.id, queued.imdbId);
  const decision = decideRating(held, { written: known?.written ?? null, writing: sentBefore ? (known?.writing ?? null) : null }, wanted);
  // An earlier try of this very write sent its value and never heard back: found there, it was written.
  if (decision.landed !== null) {
    mirrorRating(user, filmId, decision.landed);
    if (!catchUpWriteStillQueued(run, queued.position)) throw new RunNoLongerGoing();
    noteCatchUpRatingWritten(user.id, queued.imdbId, decision.landed, ratedAt);
    return 'written';
  }
  // Sent before and not found: nothing of it is in doubt any more.
  if (sentBefore) clearTraktRatingSent(user.id, queued.imdbId);
  if (known !== null && known.wanted !== null) {
    // Follow handed a rating over for this film, which waits behind this one: the later of the
    // two is left to that list, which writes it by the same rule.
    queueTraktRatings(user.id, [{ imdbId: queued.imdbId, rating: wanted, ratedAt }], new Date().toISOString());
    return 'skipped';
  }
  // A rating set later on Trakt was written since the preview: this one is no longer the member's.
  if (known !== null && known.written !== null && known.writtenRatedAt !== null && known.writtenRatedAt > ratedAt) return 'skipped';
  if (decision.outcome === 'left') return 'skipped';

  // The mark and the value in doubt, both or neither; and nothing of a run that was stopped, or of
  // a Rating dropped from it, is sent.
  const going = getDb().transaction(() => {
    if (!markCatchUpWriteSent(run, queued.position, new Date().toISOString())) return false;
    noteCatchUpRatingSent(user.id, queued.imdbId, wanted);
    return true;
  })();
  if (!going) throw new RunNoLongerGoing();
  try {
    await client.updateFilmRelationship(filmId, { rating: stars(wanted) });
  } catch (err) {
    if (certainlyNotMade(err)) {
      getDb().transaction(() => {
        markCatchUpWriteSent(run, queued.position, null);
        clearTraktRatingSent(user.id, queued.imdbId);
      })();
    }
    throw err;
  }
  // What is shown of the film follows what Letterboxd now holds, whatever became of the run.
  mirrorRating(user, filmId, wanted);
  // The member may have turned the writing of their ratings off while it was on its way: the list
  // they had deleted then keeps nothing of it.
  const kept = getDb().transaction(() => {
    if (!catchUpWriteStillQueued(run, queued.position)) return false;
    noteCatchUpRatingWritten(user.id, queued.imdbId, wanted, ratedAt);
    return true;
  })();
  if (!kept) throw new RunNoLongerGoing();
  return 'written';
}

/** What the backend holds of the member follows a write made upstream, as after any other write of theirs. */
function mirrorWatched(userId: string, filmId: string): void {
  applyWatchFlag(userId, filmId, { watched: true });
  userRatingCache.delete(`rating:${userId}:${filmId}`);
}

// ── May this run go on ──────────────────────────────────────────────

/**
 * Why a run is stopped for good before its end, whatever is left of it. None of these words is
 * one a run waits for: its end then says what happened, not what it was waiting for.
 * - `letterboxd-changed`: the Letterboxd account it was approved for is no longer the member's;
 * - `supporter-access-ended`: billing confirmed that the member is no longer a Supporter;
 * - `trakt-link-removed`: the member no longer holds a Trakt Linked Identity;
 * - `member-stopped`: the member stopped it themselves.
 */
export type CatchUpStop = 'letterboxd-changed' | 'supporter-access-ended' | 'trakt-link-removed' | 'member-stopped';

/**
 * The member, as long as the Letterboxd account they hold is the one the run was approved for;
 * null once that Linked Identity was removed or is another one. Read afresh each time: it is asked
 * again after every wait, as the member may unlink Letterboxd at any moment.
 */
function memberApprovedFor(run: CatchUpRun): Member | null {
  const user = findMemberById(run.userId);
  return user?.letterboxd_id === run.letterboxdId ? user : null;
}

/** The member's Letterboxd account changed while a write of their run was on its way to being made. */
class LetterboxdChanged extends Error {}

/**
 * Whether a member's run may go on, asked before each write. A run belongs to the Letterboxd
 * account it was approved for: once that is no longer the member's, it is stopped. So is the run
 * of a member who no longer holds a Trakt Linked Identity, and that of one billing confirms is no
 * longer a Supporter: nothing of it waits for them to come back. A Supporter access billing
 * cannot confirm, or a Letterboxd session known to be expired, makes the run wait, and drops
 * nothing.
 */
async function mayRunGoOn(run: CatchUpRun): Promise<{ user: Member } | { wait: CatchUpWait; retryMs: number } | { stop: CatchUpStop }> {
  const user = memberApprovedFor(run);
  if (!user) return { stop: 'letterboxd-changed' };
  if (findTraktIdentityOfUser(user.id) === null) return { stop: 'trakt-link-removed' };
  if (letterboxdWriteNotWorthTrying(user)) return { wait: 'letterboxd-session', retryMs: catchUpRunPace.memberRetryMs };
  let access = await getEntitlementStatus(user.id);
  // A "no" may be one billing remembers from a while back, and the end of a run cannot be taken
  // back: billing is asked afresh before a run is ended on it.
  if (access.trustworthy && !access.entitled) access = await getEntitlementStatus(user.id, { fresh: true });
  // Neither a "no" billing could not check, nor a "yes" it only remembers.
  if (!access.trustworthy) return { wait: 'supporter-unconfirmed', retryMs: catchUpRunPace.billingRetryMs };
  if (!access.entitled) return { stop: 'supporter-access-ended' };
  // Billing was waited for: who the member is, is looked at again.
  const still = memberApprovedFor(run);
  if (!still) return { stop: 'letterboxd-changed' };
  return findTraktIdentityOfUser(still.id) === null ? { stop: 'trakt-link-removed' } : { user: still };
}

/**
 * The run is stopped for good: what is left of its queue is dropped and counted. `endedFor`: why,
 * or what it was waiting for when it had written nothing for too long. False, and nothing
 * happens, when that run already ended.
 */
function stop(run: CatchUpRun, endedFor: CatchUpStop | CatchUpWait): boolean {
  if (!stopCatchUpRun(run, endedFor, new Date().toISOString())) return false;
  countCatchUp('runsStopped');
  ended(run.userId, 'Catch-Up run stopped', endedFor);
  return true;
}

const WRITTEN_COUNT = { diary: 'diaryEntries', watch_flag: 'watchFlags', rating: 'ratings' } as const;

/** The work under way for a member's run, a write or a page of their diary: a stop they ask for waits for it. */
const working = new Map<string, Promise<unknown>>();
/** The members whose stop is waiting for that work: nothing else of their run is started meanwhile. */
const stopping = new Set<string>();

/**
 * The member stops their run, named by the id of the preview they approved: what is left of its
 * queue is dropped and counted, and what it wrote stays, on Letterboxd and in its tally. A write
 * that is on its way is waited for first, for a while, so that the tally says what was written;
 * one upstream does not answer in that time is counted with what was left, and keeps its place
 * as any write that was sent. False, and nothing changes, when that run is not going: it has
 * ended, or it is another one.
 */
export async function stopCatchUpRunForMember(userId: string, runId: string): Promise<boolean> {
  if (catchUpRunGoing(userId) !== runId) return false;
  stopping.add(userId);
  let giveUp: NodeJS.Timeout | undefined;
  try {
    const waited = new Promise<void>((resolve) => {
      giveUp = setTimeout(resolve, catchUpRunPace.stopWaitMs);
    });
    await Promise.race([working.get(userId)?.catch(() => undefined), waited]);
    // Looked at again: the write that was waited for may have been its last.
    const run = findCatchUpRun(userId);
    return run?.runId === runId && run.status === 'running' && stop(run, 'member-stopped');
  } finally {
    clearTimeout(giveUp);
    stopping.delete(userId);
  }
}

/**
 * The run waits: its queue stays as it is. One that has written nothing for 30 days is stopped,
 * whatever it waited for and however often that changed: its end says what it last waited for.
 * Counted from its last write that landed, or from the moment it was handed over while none has;
 * and from no earlier than the moment Catch-Up was last open again after a closure.
 */
function hold(run: CatchUpRun, wait: CatchUpWait, retryMs: number): void {
  const now = Date.now();
  // The time Catch-Up was closed for everyone is not the run's: once it is open again, the run
  // has its 30 days afresh.
  const since = Math.max(Date.parse(run.lastWrittenAt ?? run.handedAt), catchUpReopenedAt() ?? 0);
  if (now - since >= catchUpRunPace.giveUpMs) {
    stop(run, wait);
    return;
  }
  holdCatchUpRun(run, wait, new Date(now + retryMs).toISOString(), new Date(now).toISOString());
}

/**
 * A run has ended: nothing of the member is read for it any more, and its tally is logged, as
 * counts only, with why it was stopped when it was. What was read of their Letterboxd for a
 * preview is no longer what it holds, whatever the run wrote: the reading under way is dropped,
 * and the token of their last one takes no plan. No plan is taken while a run is going, so its end
 * is the one moment that matters: a preview is never approved from a diary their own Catch-Up has
 * written to since, and the next one is read once the run is over.
 */
function ended(userId: string, line: string, reason?: string): void {
  diaries.delete(userId);
  forgetCatchUpReadingsOf(userId);
  invalidateUserCatalogs(userId);
  const run = findCatchUpRun(userId);
  if (run) logger.info({ diaryEntries: run.writtenDiaryEntries, watchFlags: run.writtenWatchFlags, ...(run.ratings > 0 && { ratings: run.writtenRatings }), skipped: run.skipped, failed: run.failed, dropped: run.dropped, ...(reason !== undefined && { reason }) }, line);
}

/**
 * A run belongs to the Letterboxd account it was approved for. That account is no longer the
 * member's: their run, if one is going, is stopped for good, and nothing more of it is written,
 * whatever Letterboxd account they link afterwards.
 */
export function stopCatchUpRunOfLetterboxd(userId: string): void {
  const run = findCatchUpRun(userId);
  if (run?.status === 'running') stop(run, 'letterboxd-changed');
  diaries.delete(userId);
}

/**
 * The member no longer holds a Trakt Linked Identity: their run, if one is going, is abandoned
 * there and then, and nothing more of it is written, also once Trakt is linked again.
 */
export function abandonCatchUpRunWithoutTrakt(userId: string): void {
  const run = findCatchUpRun(userId);
  if (run?.status === 'running') stop(run, 'trakt-link-removed');
}

/**
 * The member turned the writing of their Trakt ratings off: the Ratings left in their run, if one
 * is going, are dropped and counted, and its Diary Entries and Watch Flags go on. One that is on
 * its way at that very moment may still land on Letterboxd; nothing is kept of it.
 */
export function dropCatchUpRatingsOf(userId: string): void {
  const { dropped, finished } = dropCatchUpRatings(userId, new Date().toISOString());
  if (dropped > 0) countCatchUp('ratingsDropped', dropped);
  if (finished) {
    countCatchUp('runsFinished');
    ended(userId, 'Catch-Up run finished');
  }
}

/** Has a run that waits for the member's Letterboxd session be tried now: they just signed in again. */
export function wakeCatchUpRunWaitingForSession(userId: string): void {
  if (wakeCatchUpRun(userId, 'letterboxd-session', new Date().toISOString())) runsMayBeGoing = true;
}

// ── The worker's turn ───────────────────────────────────────────────

/**
 * Works on a run, unless its member is stopping it: what is under way for them is kept, so that
 * their stop can wait for it. False when nothing was started.
 */
async function turnOf(run: CatchUpRun): Promise<boolean> {
  if (stopping.has(run.userId)) return false;
  const work = workOn(run);
  working.set(run.userId, work);
  try {
    return await work;
  } finally {
    if (working.get(run.userId) === work) working.delete(run.userId);
  }
}

/**
 * Deals with the next write of a run, or reads a page of the member's diary for it. True when
 * the run may go on at once; false when it waits, or has ended.
 */
async function workOn(run: CatchUpRun): Promise<boolean> {
  const gate = await mayRunGoOn(run);
  if ('stop' in gate) {
    stop(run, gate.stop);
    return false;
  }
  if ('wait' in gate) {
    hold(run, gate.wait, gate.retryMs);
    return false;
  }
  const { user } = gate;
  // Of this very run, still going: billing was waited for, and the run may have been stopped meanwhile.
  const queued = nextCatchUpWrite(run);
  if (!queued) {
    if (finishCatchUpRun(run, new Date().toISOString())) {
      countCatchUp('runsFinished');
      ended(user.id, 'Catch-Up run finished');
    }
    return false;
  }
  let outcome: WriteOutcome | 'read' | 'queued';
  try {
    // Optional, like every background call: it gives up on a rate limit at once and waits behind
    // the calls a member's request needs. And the client library logs nothing of it: its lines
    // name each film, which here would spell out what one member watched.
    outcome = await optionalUpstream(() =>
      withoutClientLogs(async () => {
        // A slot may have been waited for. The member's client is kept by account, not by
        // Letterboxd account: it is asked for in the very moment that account is seen to be the
        // one the run was approved for, and every call of this write is then made with it.
        const approvedFor = memberApprovedFor(run);
        if (!approvedFor) throw new LetterboxdChanged();
        const client = await createClientForUser(approvedFor);
        // Their session may have been renewed: the run may have been stopped meanwhile. From here
        // to the first read of this write nothing waits.
        if (!stillGoing(run)) throw new RunNoLongerGoing();
        if (queued.kind === 'rating') return writePlannedRating(client, approvedFor, run, queued);
        return queued.kind === 'diary' ? writeDiaryEntry(client, approvedFor, run, queued) : writeWatchFlag(client, approvedFor, run, queued);
      }),
    );
  } catch (err) {
    if (err instanceof LetterboxdChanged) {
      stop(run, 'letterboxd-changed');
      return false;
    }
    if (err instanceof RunNoLongerGoing) return false;
    const failure = classify(err);
    if (failure !== 'film') {
      hold(run, failure, failure === 'letterboxd-session' ? catchUpRunPace.memberRetryMs : catchUpRunPace.pauseMs);
      // Class and status only: an upstream error names the path asked, and a write's path is a film.
      if (failure === 'letterboxd-unavailable') logger.warn({ err: err instanceof Error ? err.name : 'unknown', ...(err instanceof UpstreamError && { status: err.status }) }, 'Catch-Up write step failed');
      return false;
    }
    outcome = 'failed';
  }
  if (outcome === 'queued') {
    // The plan keeps its order: nothing after this write is made before it.
    hold(run, 'viewing-queued', catchUpRunPace.pauseMs);
    return false;
  }
  releaseCatchUpRun(run);
  if (outcome === 'read') return true;
  const settled = settleCatchUpWrite(run, queued, outcome, new Date().toISOString());
  countCatchUp(outcome === 'written' ? WRITTEN_COUNT[queued.kind] : outcome);
  if (settled.finished) {
    countCatchUp('runsFinished');
    ended(user.id, 'Catch-Up run finished');
    return false;
  }
  // A film's own failure costs its write and the rest goes on. Write after write failing is
  // something else, whatever each answer says: the run slows down to one try an hour, so that a
  // trouble that is not the films' does not burn its queue, and takes its pace again once a
  // write lands.
  if (outcome === 'failed' && settled.failuresInARow >= catchUpRunPace.failuresInARow) {
    hold(run, 'repeated-failures', catchUpRunPace.failuresPauseMs);
    return false;
  }
  return true;
}

/**
 * What a failure says. Only a failure of the film's own (Letterboxd does not have it, or refuses
 * that write) costs the write; every other one makes the run wait with its queue whole, so that
 * an outage, a busy evening or an expired session never burns a plan as "failed".
 */
function classify(err: unknown): 'film' | CatchUpWait {
  if (err instanceof FilmFailure) return 'film';
  if (err instanceof DiaryReadFailure) return 'letterboxd-unavailable';
  // The member's session could not be renewed in the middle of a call: whatever the answer, it
  // says nothing of the film. A refusal there is their session, expired.
  if (err instanceof UpstreamError && err.path === '/auth/token' && err.status !== 429 && err.status < 500) return 'letterboxd-session';
  if (err instanceof SessionExpiredError) return 'letterboxd-session';
  if (err instanceof NoFreeSlotError) return 'peak';
  // Neither upstream nor Cinemeta knows the film, and both said so: there is nothing to wait for.
  // Cinemeta not answering is another matter: nobody can tell, and the write waits.
  if (err instanceof ResolverUnavailableError) return err.filmUnknown ? 'film' : 'letterboxd-unavailable';
  if (err instanceof UpstreamError) {
    if (err.status === 401) return 'letterboxd-session';
    if (err.status === 429) return 'peak';
    // Refused for a reason that is not the film's: the member's account, or this application.
    if (err.status === 403) return 'letterboxd-unavailable';
    if (err.status >= 400 && err.status < 500) return 'film';
  }
  return 'letterboxd-unavailable';
}

/** What a restart leaves in memory of the runs: nothing. Their queues, counters and marks are in the database. */
export function forgetCatchUpRunsInMemory(): void {
  diaries.clear();
  working.clear();
  stopping.clear();
  runsMayBeGoing = true;
  forgetCatchUpOpening();
}

/** Whether a run has a write it may make now. Costs nothing while no run is held: no query, no call, no log. */
export function catchUpWriteDue(): boolean {
  if (!runsMayBeGoing) return false;
  if (findNextCatchUpRunDue(new Date().toISOString())) return true;
  runsMayBeGoing = hasCatchUpRunGoing();
  return false;
}

/**
 * One turn of the background worker for the runs: false when no run used it, so that the turn
 * goes to other background work.
 *
 * Before a run is written, the Traktboxd service is asked whether Catch-Up is open for everyone,
 * and only once a run has a write to make: a backend with no run asks nothing. While Catch-Up is
 * closed, or the service cannot say, the turn is not used: nothing is written, no run is touched
 * (its queue, its place in the line and what it waits for stay as they are, and nothing is counted
 * as failed), and the writing goes on by itself once the service says open.
 */
export async function runCatchUpWriteStep(): Promise<boolean> {
  if (!catchUpWriteDue()) return false;
  if (!(await catchUpIsOpen())) return false;
  const run = findNextCatchUpRunDue(new Date().toISOString());
  if (!run) return false;
  // To the back of the line: the next turn goes to another member's run, if there is one.
  markCatchUpTurn(run.userId, new Date().toISOString());
  const until = performance.now() + catchUpRunPace.turnMs;
  let goOn = await turnOf(run);
  // Fast while the budget is free: the turn goes on writing for as long as nobody else calls
  // upstream. A member's request being served, a refusal or a failure ends it at once, and at the
  // peak a turn is one write, or none.
  while (goOn && performance.now() < until && upstreamIsFree()) {
    const going = findCatchUpRun(run.userId);
    if (going?.status !== 'running') break;
    goOn = await turnOf(going);
  }
  return true;
}
