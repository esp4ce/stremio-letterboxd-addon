import { getDb } from '../index.js';

/** One write of an approved Catch-Up plan, as the Traktboxd service hands it over. */
export type PlannedWrite =
  | {
      kind: 'diary-entry';
      imdbId: string;
      /** The moment Trakt gives for the viewing. */
      watchedAt: string;
      /** That day in the member's own timezone: YYYY-MM-DD. */
      localDate: string;
      /** The Rewatch mark, as the plan gives it: written as it is. */
      rewatch: boolean;
    }
  | { kind: 'watch-flag'; imdbId: string }
  /** A Rating: the Trakt rating, on Trakt's scale of 1 to 10, and the moment it was set there. */
  | { kind: 'rating'; imdbId: string; rating: number; ratedAt: string };

export type CatchUpRunStatus = 'running' | 'finished' | 'stopped';

/** A member's run: its state, its counters and its dates. Nothing about films. */
export interface CatchUpRun {
  userId: string;
  /** The id of the preview the member approved. */
  runId: string;
  /** The Letterboxd account it was approved for. */
  letterboxdId: string;
  status: CatchUpRunStatus;
  diaryEntries: number;
  watchFlags: number;
  ratings: number;
  writtenDiaryEntries: number;
  writtenWatchFlags: number;
  writtenRatings: number;
  skipped: number;
  failed: number;
  dropped: number;
  handedAt: string;
  /** When a write of it last landed; null while none has. */
  lastWrittenAt: string | null;
  endedAt: string | null;
  endedFor: string | null;
  waitingFor: string | null;
  waitingSince: string | null;
  nextTurnAt: string;
}

interface RunRow {
  user_id: string;
  run_id: string;
  letterboxd_id: string;
  status: CatchUpRunStatus;
  diary_entries: number;
  watch_flags: number;
  ratings: number;
  written_diary_entries: number;
  written_watch_flags: number;
  written_ratings: number;
  skipped: number;
  failed: number;
  dropped: number;
  handed_at: string;
  last_written_at: string | null;
  ended_at: string | null;
  ended_for: string | null;
  waiting_for: string | null;
  waiting_since: string | null;
  next_turn_at: string;
}

function toRun(row: RunRow): CatchUpRun {
  return {
    userId: row.user_id,
    runId: row.run_id,
    letterboxdId: row.letterboxd_id,
    status: row.status,
    diaryEntries: row.diary_entries,
    watchFlags: row.watch_flags,
    ratings: row.ratings,
    writtenDiaryEntries: row.written_diary_entries,
    writtenWatchFlags: row.written_watch_flags,
    writtenRatings: row.written_ratings,
    skipped: row.skipped,
    failed: row.failed,
    dropped: row.dropped,
    handedAt: row.handed_at,
    lastWrittenAt: row.last_written_at,
    endedAt: row.ended_at,
    endedFor: row.ended_for,
    waitingFor: row.waiting_for,
    waitingSince: row.waiting_since,
    nextTurnAt: row.next_turn_at,
  };
}

/** A write still in the queue. */
export interface QueuedWrite {
  position: number;
  kind: 'diary' | 'watch_flag' | 'rating';
  imdbId: string;
  localDate: string | null;
  watchedAt: string | null;
  rewatch: boolean;
  /** Since when it is being sent upstream, when an earlier try got no answer. */
  writingSince: string | null;
  /** A Rating's value, on Trakt's scale, and the moment it was set on Trakt; null for the other kinds. */
  rating: number | null;
  ratedAt: string | null;
}

interface WriteRow {
  position: number;
  kind: 'diary' | 'watch_flag' | 'rating';
  imdb_id: string;
  local_date: string | null;
  watched_at: string | null;
  rewatch: number | null;
  writing_since: string | null;
  rating: number | null;
  rated_at: string | null;
}

/** The member's last run, running or ended; null when they never had one. */
export function findCatchUpRun(userId: string): CatchUpRun | null {
  const row = getDb().prepare('SELECT * FROM traktboxd_catch_up_runs WHERE user_id = ?').get(userId) as RunRow | undefined;
  return row ? toRun(row) : null;
}

/**
 * Holds an approved plan for a member: the run and every write of it, or nothing. `held`: this
 * very plan is already held, and nothing changes. `another`: a run of theirs is still going, and
 * a member has one at a time. An ended run gives way to the new one. `approvedFor` is asked as
 * the plan is held, in the same go: the Letterboxd account the plan may be written to, or why it
 * may be written to none (`outdated`, `unlinked`), and then that is the answer and nothing is held.
 */
export function holdCatchUpPlan<Refusal extends string>(
  userId: string,
  runId: string,
  writes: PlannedWrite[],
  now: string,
  approvedFor: () => { letterboxdId: string } | { refused: Refusal },
): 'accepted' | 'held' | 'another' | Refusal {
  const db = getDb();
  return db.transaction((): 'accepted' | 'held' | 'another' | Refusal => {
    const held = findCatchUpRun(userId);
    if (held?.runId === runId) return 'held';
    if (held?.status === 'running') return 'another';
    const approved = approvedFor();
    if ('refused' in approved) return approved.refused;
    const { letterboxdId } = approved;
    db.prepare('DELETE FROM traktboxd_catch_up_runs WHERE user_id = ?').run(userId);
    const count = (kind: PlannedWrite['kind']) => writes.filter((write) => write.kind === kind).length;
    db.prepare('INSERT INTO traktboxd_catch_up_runs (user_id, run_id, letterboxd_id, diary_entries, watch_flags, ratings, handed_at, next_turn_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      userId,
      runId,
      letterboxdId,
      count('diary-entry'),
      count('watch-flag'),
      count('rating'),
      now,
      now,
    );
    const insert = db.prepare('INSERT INTO traktboxd_catch_up_writes (user_id, position, kind, imdb_id, local_date, watched_at, rewatch, rating, rated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    // A Rating is written once every Diary Entry and Watch Flag of the plan is, wherever the plan
    // put it: setting one marks its film watched, and a Diary Entry written after it would be
    // taken for a Rewatch. Each kind keeps the order the plan gave it.
    const ordered = [...writes.filter((write) => write.kind !== 'rating'), ...writes.filter((write) => write.kind === 'rating')];
    ordered.forEach((write, position) => {
      if (write.kind === 'diary-entry') insert.run(userId, position, 'diary', write.imdbId, write.localDate, write.watchedAt, write.rewatch ? 1 : 0, null, null);
      else if (write.kind === 'watch-flag') insert.run(userId, position, 'watch_flag', write.imdbId, null, null, null, null, null);
      // One way of writing a moment, so that two of them compare as text.
      else insert.run(userId, position, 'rating', write.imdbId, null, null, null, write.rating, new Date(write.ratedAt).toISOString());
    });
    return 'accepted';
  })();
}

/** The run whose turn it is: one still going that may be written now, the one that waited longest first. */
export function findNextCatchUpRunDue(now: string): CatchUpRun | null {
  const row = getDb()
    .prepare(`SELECT * FROM traktboxd_catch_up_runs WHERE status = 'running' AND next_turn_at <= ? ORDER BY last_turn_at IS NOT NULL, last_turn_at, handed_at LIMIT 1`)
    .get(now) as RunRow | undefined;
  return row ? toRun(row) : null;
}

/** Whether any run is still going, due or not. */
export function hasCatchUpRunGoing(): boolean {
  return getDb().prepare(`SELECT 1 FROM traktboxd_catch_up_runs WHERE status = 'running' LIMIT 1`).get() !== undefined;
}

/** The run takes its turn now: the next one goes to another member's. */
export function markCatchUpTurn(userId: string, now: string): void {
  getDb().prepare('UPDATE traktboxd_catch_up_runs SET last_turn_at = ? WHERE user_id = ?').run(now, userId);
}

/**
 * A run, named by its member and by the preview it came from. What is done for a run is done to
 * that very run while it is still going, and to no other: one that was stopped is left as it
 * ended, and the plan its member approved since is never touched in its name.
 */
export type RunKey = Pick<CatchUpRun, 'userId' | 'runId'>;

/** True for the member (first parameter) whose run still going is this one (second parameter). */
const RUN_GOING = `EXISTS (SELECT 1 FROM traktboxd_catch_up_runs r WHERE r.user_id = ? AND r.run_id = ? AND r.status = 'running')`;

/** The next write of a run's queue, in the order of the plan; null when it has none left, or is no longer going. */
export function nextCatchUpWrite(run: RunKey): QueuedWrite | null {
  const row = getDb().prepare(`SELECT * FROM traktboxd_catch_up_writes WHERE user_id = ? AND ${RUN_GOING} ORDER BY position LIMIT 1`).get(run.userId, run.userId, run.runId) as WriteRow | undefined;
  if (!row) return null;
  return { position: row.position, kind: row.kind, imdbId: row.imdb_id, localDate: row.local_date, watchedAt: row.watched_at, rewatch: row.rewatch === 1, writingSince: row.writing_since, rating: row.rating, ratedAt: row.rated_at };
}

/** What became of a write: written, skipped because it was already there, or failed for a reason of the film's own. */
export type WriteOutcome = 'written' | 'skipped' | 'failed';

const WRITTEN_COUNTER = { diary: 'written_diary_entries', watch_flag: 'written_watch_flags', rating: 'written_ratings' } as const;

/**
 * A write is dealt with: it leaves the queue and is counted, in one go. The run is finished with
 * the last one. Says whether this was the last, and how many writes have failed in a row since
 * one last landed. No place held in the Native Sync queue is given up here: one given up as
 * failed that held a place had been sent and never answered, and such a write may have been made.
 */
export function settleCatchUpWrite(run: RunKey, write: QueuedWrite, outcome: WriteOutcome, now: string): { finished: boolean; failuresInARow: number } {
  const db = getDb();
  const { userId } = run;
  const counter = outcome === 'written' ? WRITTEN_COUNTER[write.kind] : outcome;
  return db.transaction(() => {
    // Of this very run: a write that was on its way as its run was stopped settles nothing.
    const removed = db.prepare(`DELETE FROM traktboxd_catch_up_writes WHERE user_id = ? AND position = ? AND ${RUN_GOING}`).run(userId, write.position, userId, run.runId).changes;
    if (removed === 0) return { finished: false, failuresInARow: 0 };
    db.prepare(`UPDATE traktboxd_catch_up_runs SET ${counter} = ${counter} + 1 WHERE user_id = ?`).run(userId);
    if (outcome === 'written') db.prepare('UPDATE traktboxd_catch_up_runs SET last_written_at = ?, failures_in_a_row = 0 WHERE user_id = ?').run(now, userId);
    if (outcome === 'failed') db.prepare('UPDATE traktboxd_catch_up_runs SET failures_in_a_row = failures_in_a_row + 1 WHERE user_id = ?').run(userId);
    const { failuresInARow } = db.prepare('SELECT failures_in_a_row AS failuresInARow FROM traktboxd_catch_up_runs WHERE user_id = ?').get(userId) as { failuresInARow: number };
    const left = db.prepare('SELECT 1 FROM traktboxd_catch_up_writes WHERE user_id = ? LIMIT 1').get(userId) !== undefined;
    if (!left) db.prepare(`UPDATE traktboxd_catch_up_runs SET status = 'finished', ended_at = ?, waiting_for = NULL, waiting_since = NULL WHERE user_id = ?`).run(now, userId);
    return { finished: !left, failuresInARow };
  })();
}

/**
 * Marks a write as being sent upstream, before it is: one that then gets no answer is looked for
 * before it is sent again. Null takes the mark away: the write was certainly not made. False when
 * the run is no longer going: nothing is marked, and nothing of it is to be sent.
 */
export function markCatchUpWriteSent(run: RunKey, position: number, since: string | null): boolean {
  return getDb().prepare(`UPDATE traktboxd_catch_up_writes SET writing_since = ? WHERE user_id = ? AND position = ? AND ${RUN_GOING}`).run(since, run.userId, position, run.userId, run.runId).changes > 0;
}

/**
 * The run waits: nothing of it is written before `nextTurnAt`. `since` stays the moment it began
 * to wait for that reason, however many times it is told so.
 */
export function holdCatchUpRun(run: RunKey, waitingFor: string, nextTurnAt: string, now: string): void {
  getDb()
    .prepare(
      `UPDATE traktboxd_catch_up_runs
       SET waiting_since = CASE WHEN waiting_for = ? THEN waiting_since ELSE ? END, waiting_for = ?, next_turn_at = ?
       WHERE user_id = ? AND run_id = ? AND status = 'running'`,
    )
    .run(waitingFor, now, waitingFor, nextTurnAt, run.userId, run.runId);
}

/** The run waits for nothing any more. */
export function releaseCatchUpRun(run: RunKey): void {
  getDb().prepare('UPDATE traktboxd_catch_up_runs SET waiting_for = NULL, waiting_since = NULL WHERE user_id = ? AND run_id = ? AND waiting_for IS NOT NULL').run(run.userId, run.runId);
}

/** Has a run that waits for this be tried now, not at its next try. */
export function wakeCatchUpRun(userId: string, waitingFor: string, now: string): boolean {
  return getDb().prepare(`UPDATE traktboxd_catch_up_runs SET next_turn_at = ? WHERE user_id = ? AND status = 'running' AND waiting_for = ?`).run(now, userId, waitingFor).changes > 0;
}

/**
 * Stops a run for good: what is left of its queue is dropped and counted, and its tally stays.
 * Nothing written is taken back, and no place held in the Native Sync queue is given up: a write
 * that was sent and never answered may have been made, and nobody will look for it any more, so
 * its place stays for as long as Follow reaches its day, as that of a write that landed. A write
 * never sent holds none. False, and nothing changes, when that run is no longer going.
 */
export function stopCatchUpRun(run: RunKey, endedFor: string, now: string): boolean {
  const db = getDb();
  const { userId } = run;
  return db.transaction(() => {
    const going = findCatchUpRun(userId);
    if (going?.runId !== run.runId || going.status !== 'running') return false;
    const dropped = db.prepare('DELETE FROM traktboxd_catch_up_writes WHERE user_id = ?').run(userId).changes;
    db.prepare(`UPDATE traktboxd_catch_up_runs SET status = 'stopped', dropped = dropped + ?, ended_at = ?, ended_for = ?, waiting_for = NULL, waiting_since = NULL WHERE user_id = ? AND status = 'running'`).run(dropped, now, endedFor, userId);
    return true;
  })();
}

/** A run whose queue is empty has nothing left to write: it is finished. False when that run is no longer going. */
export function finishCatchUpRun(run: RunKey, now: string): boolean {
  return (
    getDb().prepare(`UPDATE traktboxd_catch_up_runs SET status = 'finished', ended_at = ?, waiting_for = NULL, waiting_since = NULL WHERE user_id = ? AND run_id = ? AND status = 'running'`).run(now, run.userId, run.runId).changes > 0
  );
}

/**
 * Whether this write is still in the queue of this very run, still going: asked once a write that
 * was sent has landed, before anything is kept of it. A run stopped meanwhile, or a write dropped
 * from it, keeps nothing.
 */
export function catchUpWriteStillQueued(run: RunKey, position: number): boolean {
  return getDb().prepare(`SELECT 1 FROM traktboxd_catch_up_writes WHERE user_id = ? AND position = ? AND ${RUN_GOING}`).get(run.userId, position, run.userId, run.runId) !== undefined;
}

/**
 * Drops the Ratings left in the queue of a member's run that is still going, counted as dropped:
 * they turned the writing of their Trakt ratings off. Its Diary Entries and Watch Flags stay. A
 * run left with nothing to write is finished. Says how many were dropped, and whether that ended
 * the run.
 */
export function dropCatchUpRatings(userId: string, now: string): { dropped: number; finished: boolean } {
  const db = getDb();
  return db.transaction(() => {
    const going = findCatchUpRun(userId);
    if (going?.status !== 'running') return { dropped: 0, finished: false };
    const dropped = db.prepare(`DELETE FROM traktboxd_catch_up_writes WHERE user_id = ? AND kind = 'rating'`).run(userId).changes;
    if (dropped === 0) return { dropped: 0, finished: false };
    db.prepare('UPDATE traktboxd_catch_up_runs SET dropped = dropped + ? WHERE user_id = ?').run(dropped, userId);
    const left = db.prepare('SELECT 1 FROM traktboxd_catch_up_writes WHERE user_id = ? LIMIT 1').get(userId) !== undefined;
    if (!left) db.prepare(`UPDATE traktboxd_catch_up_runs SET status = 'finished', ended_at = ?, waiting_for = NULL, waiting_since = NULL WHERE user_id = ?`).run(now, userId);
    return { dropped, finished: !left };
  })();
}
