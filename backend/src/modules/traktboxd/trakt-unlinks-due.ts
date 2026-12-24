import { listAbsorbedIds } from '../../db/repositories/account-merge.repository.js';
import { forgetTraktUnlink, listTraktUnlinksDue } from '../../db/repositories/trakt-unlink.repository.js';
import { createChildLogger } from '../../lib/logger.js';
import { TraktboxdUnavailableError, unlinkTrakt } from './traktboxd-client.js';

const logger = createChildLogger('traktboxd');

/**
 * The ids the Traktboxd service may hold a Trakt key under for a Stremboxd Account: its own, and
 * those of the accounts merged into it. A merge moves the Trakt Linked Identity over, and the
 * service is told nothing of it: the key stays under the id of the account that linked it.
 */
export function traktKeyIdsOf(accountId: string): string[] {
  return [accountId, ...listAbsorbedIds(accountId)];
}

/** How often the service is asked again to unlink the accounts it could not be reached for. */
const RETRY_EVERY_MS = 15 * 60_000;

/**
 * Asks the Traktboxd service again to unlink each account it could not be reached for, as the
 * account was deleted or as its Letterboxd was unlinked, and forgets an account once the service
 * unlinked it. With none waiting, nobody is called.
 */
export async function finishTraktUnlinks(): Promise<void> {
  const due = listTraktUnlinksDue();
  if (due.length === 0) return;
  let unlinked = 0;
  for (const accountId of due) {
    try {
      await unlinkTrakt(accountId);
    } catch (error) {
      if (!(error instanceof TraktboxdUnavailableError)) throw error;
      // The service is still out of reach: the others would fail the same way, and all wait for the next try.
      break;
    }
    forgetTraktUnlink(accountId);
    unlinked++;
  }
  // Counts only: a log line holds no account id.
  logger.info({ unlinked, waiting: due.length - unlinked }, 'Deleted accounts unlinked from Trakt');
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
