import {
  findCatchUpRun,
  findNextCatchUpRunDue,
  hasCatchUpRunGoing,
  holdCatchUpPlan,
  markCatchUpTurn,
  nextCatchUpWrite,
  settleCatchUpWrite,
  type CatchUpRun,
  type PlannedWrite,
  type QueuedWrite,
} from '../../db/repositories/traktboxd-catch-up.repository.js';
import { findMemberById, type Member } from '../../db/repositories/user.repository.js';
import { withoutClientLogs } from '../../lib/catalog-client-setup.js';
import { optionalUpstream } from '../../lib/retry.js';
import { createChildLogger } from '../../lib/logger.js';
import { resolveFilmForWrite } from '../native-sync/film-resolver.js';
import { createClientForUser } from '../stremio/user-client.service.js';

const logger = createChildLogger('traktboxd-catch-up-run');

/**
 * A Catch-Up run: the plan a member approved on the Traktboxd site, held here in a queue and
 * written by the background worker on the turns it shares with the Full Loads, so that it never
 * passes ahead of a member's requests. The queue is the only place its films are held, a write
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
      written: { diaryEntries: number; watchFlags: number };
      /** Already there when their turn came. */
      skipped: number;
      /** Could not be written, for a reason of the film's own. */
      failed: number;
      /** Left unwritten when the run was stopped. */
      dropped: number;
    };

function told(run: CatchUpRun): CatchUpRunTold {
  return {
    status: run.status,
    runId: run.runId,
    handedAt: run.handedAt,
    ...(run.endedAt !== null && { endedAt: run.endedAt }),
    diaryEntries: run.diaryEntries,
    watchFlags: run.watchFlags,
    written: { diaryEntries: run.writtenDiaryEntries, watchFlags: run.writtenWatchFlags },
    skipped: run.skipped,
    failed: run.failed,
    dropped: run.dropped,
  };
}

/** Where the member's last run stands. */
export function catchUpRunState(userId: string): CatchUpRunTold {
  const run = findCatchUpRun(userId);
  return run ? told(run) : { status: 'none' };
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
 * shown. Handing the same one again changes nothing.
 */
export function takeCatchUpPlan(userId: string, runId: string, writes: PlannedWrite[]): { status: 'accepted' | 'already-held'; run: CatchUpRunTold } | { status: 'refused'; reason: 'run-held' } {
  const outcome = holdCatchUpPlan(userId, runId, writes, new Date().toISOString());
  if (outcome === 'another') return { status: 'refused', reason: 'run-held' };
  runsMayBeGoing = true;
  // Counts only: no account, no film.
  if (outcome === 'accepted') logger.info({ writes: writes.length }, 'Catch-Up plan held');
  return { status: outcome === 'held' ? 'already-held' : 'accepted', run: catchUpRunState(userId) };
}

type MemberClient = Awaited<ReturnType<typeof createClientForUser>>;

/** Writes one write of the queue, and says what became of it. */
async function write(client: MemberClient, queued: QueuedWrite): Promise<'written'> {
  const film = await resolveFilmForWrite(client, queued.imdbId);
  if (!film) throw new Error('unresolved');
  if (queued.kind === 'watch_flag') await client.updateFilmRelationship(film.letterboxdFilmId, { watched: true });
  // The Rewatch mark is the plan's: what the member approved, never worked out again here.
  else await client.createDiaryEntry({ filmId: film.letterboxdFilmId, diaryDate: queued.localDate ?? '', rewatch: queued.rewatch });
  return 'written';
}

/** Deals with the next write of a member's queue. */
async function writeNext(user: Member): Promise<void> {
  const queued = nextCatchUpWrite(user.id);
  if (!queued) return;
  // Optional, like every background call: it gives up on a rate limit at once and waits behind
  // the calls a member's request needs. And the client library logs nothing of it: its lines name
  // each film, which here would spell out what one member watched.
  const outcome = await optionalUpstream(() => withoutClientLogs(async () => write(await createClientForUser(user), queued)));
  const finished = settleCatchUpWrite(user.id, queued, outcome, new Date().toISOString());
  if (finished) {
    const run = findCatchUpRun(user.id);
    if (run) logger.info({ diaryEntries: run.writtenDiaryEntries, watchFlags: run.writtenWatchFlags, skipped: run.skipped, failed: run.failed }, 'Catch-Up run finished');
  }
}

/**
 * One turn of the background worker for the runs: false when no run used it, so that the turn
 * goes to other background work.
 */
export async function runCatchUpWriteStep(): Promise<boolean> {
  if (!runsMayBeGoing) return false;
  const run = findNextCatchUpRunDue(new Date().toISOString());
  if (!run) {
    runsMayBeGoing = hasCatchUpRunGoing();
    return false;
  }
  markCatchUpTurn(run.userId, new Date().toISOString());
  const user = findMemberById(run.userId);
  if (!user) return false;
  await writeNext(user);
  return true;
}
