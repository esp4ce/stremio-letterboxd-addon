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

/** How often the service is asked again to unlink the deleted accounts it could not be reached for. */
const RETRY_EVERY_MS = 15 * 60_000;

/**
 * Asks the Traktboxd service again to unlink each deleted account it could not be reached for, and
 * forgets an account once the service unlinked it. With none waiting, nobody is called.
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

/** Tries again on a timer for as long as the backend runs. Returns a stop function. */
export function startTraktUnlinkRetries(): () => void {
  let inflight: Promise<void> | null = null;
  const timer = setInterval(() => {
    if (inflight) return;
    inflight = finishTraktUnlinks()
      .catch((error: unknown) => logger.error({ reason: error instanceof Error ? error.name : 'unknown' }, 'Unlinking deleted accounts from Trakt crashed'))
      .finally(() => {
        inflight = null;
      });
  }, RETRY_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
