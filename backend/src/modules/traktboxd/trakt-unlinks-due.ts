import { listAbsorbedIds } from '../../db/repositories/account-merge.repository.js';
import { forgetTraktUnlink, isTraktUnlinkDue, listTraktUnlinksDue } from '../../db/repositories/trakt-unlink.repository.js';
import { createChildLogger } from '../../lib/logger.js';
import { TraktboxdUnavailableError, unlinkTrakt } from './traktboxd-client.js';

const logger = createChildLogger('traktboxd');

/**
 * The ids the Traktboxd service may hold a Trakt key under for a Stremboxd Account: its own, and
 * those of the accounts merged into it. A merge once moved the Trakt Linked Identity over and
 * told the service nothing of it, the key staying under the id of the account that linked it. A
 * merge now unlinks the Trakt of the account that goes (see absorbAccount); the ids of earlier
 * merges are still asked for, which is harmless for one the service holds nothing under.
 */
export function traktKeyIdsOf(accountId: string): string[] {
  return [accountId, ...listAbsorbedIds(accountId)];
}

/**
 * Has the Traktboxd service unlink Trakt for each of these ids, one after the other: for each, the
 * service revokes the Trakt key it holds and deletes all it keeps. Returns the ids still due: from
 * the first the service could not be reached for, the rest are not waited for in turn. `withinMs`:
 * how long the service is waited for in all, when the member is not to wait as long as an
 * unlinking usually may take; the ids that time did not reach are still due.
 */
export async function unlinkTraktWhereReached(ids: string[], withinMs?: number): Promise<string[]> {
  const until = withinMs === undefined ? null : Date.now() + withinMs;
  for (const [index, id] of ids.entries()) {
    const left = until === null ? undefined : until - Date.now();
    if (left !== undefined && left <= 0) return ids.slice(index);
    try {
      await unlinkTrakt(id, left);
    } catch (error) {
      if (!(error instanceof TraktboxdUnavailableError)) throw error;
      return ids.slice(index);
    }
  }
  return [];
}

/**
 * Asks the service now, and not for long, to unlink ids already kept as due: the member waits on
 * a page. An id the service unlinked is no longer due; the others stay kept, and are asked for
 * again on the clock (see finishTraktUnlinks). A service out of reach stops nothing.
 */
export async function unlinkTraktKeptAsDue(ids: string[], withinMs: number): Promise<void> {
  const stillDue = new Set(await unlinkTraktWhereReached(ids, withinMs));
  for (const id of ids) if (!stillDue.has(id)) forgetTraktUnlink(id);
}

/** How often the service is asked again to unlink the accounts it could not be reached for. */
const RETRY_EVERY_MS = 15 * 60_000;

/** The unlinkings the service is being asked for at this moment, on the clock, by account. */
const onTheirWay = new Map<string, Promise<void>>();

/**
 * Resolves once the service has answered the unlinking it is being asked for this account on the
 * clock, if there is one. A link the service makes anew for an account is recorded only then: an
 * unlinking that reached the service after that link was made would undo it there.
 */
export async function traktUnlinkOnItsWay(accountId: string): Promise<void> {
  await onTheirWay.get(accountId)?.catch(() => undefined);
}

/**
 * Asks the Traktboxd service again to unlink each account it could not be reached for, as the
 * account was deleted or as its Letterboxd was unlinked, and forgets an account once the service
 * unlinked it. With none waiting, nobody is called. An account is asked for only if it still
 * waits when its turn comes: one that linked Trakt anew while the service was asked for another
 * no longer does, and an unlinking still due never undoes the link an account made since.
 */
export async function finishTraktUnlinks(): Promise<void> {
  const due = listTraktUnlinksDue();
  if (due.length === 0) return;
  let unlinked = 0;
  for (const accountId of due) {
    if (!isTraktUnlinkDue(accountId)) continue;
    const asked = unlinkTrakt(accountId);
    onTheirWay.set(accountId, asked);
    try {
      await asked;
    } catch (error) {
      if (!(error instanceof TraktboxdUnavailableError)) throw error;
      // The service is still out of reach: the others would fail the same way, and all wait for the next try.
      break;
    } finally {
      onTheirWay.delete(accountId);
    }
    forgetTraktUnlink(accountId);
    unlinked++;
  }
  // Counts only: a log line holds no account id. Those that wait are counted as the try ends.
  logger.info({ unlinked, waiting: listTraktUnlinksDue().length }, 'Accounts still to unlink from Trakt asked for again');
}

/** How long after the backend starts the first try is made: a backend restarted often still gets through what waits. */
const FIRST_TRY_AFTER_MS = 30_000;

/**
 * Tries shortly after the backend starts, then on a timer for as long as it runs. Returns a stop
 * function, which resolves once the try under way, if any, has ended.
 */
export function startTraktUnlinkRetries(): () => Promise<void> {
  let inflight: Promise<void> | null = null;
  const tryNow = () => {
    if (inflight) return;
    inflight = finishTraktUnlinks()
      .catch((error: unknown) => logger.error({ reason: error instanceof Error ? error.name : 'unknown' }, 'Unlinking deleted accounts from Trakt crashed'))
      .finally(() => {
        inflight = null;
      });
  };
  const first = setTimeout(tryNow, FIRST_TRY_AFTER_MS);
  const timer = setInterval(tryNow, RETRY_EVERY_MS);
  first.unref();
  timer.unref();
  return async () => {
    clearTimeout(first);
    clearInterval(timer);
    await inflight;
  };
}
