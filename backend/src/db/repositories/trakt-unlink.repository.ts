import { getDb } from '../index.js';

/**
 * The accounts the Traktboxd service still has to unlink: it could not be reached as each was
 * deleted, or as its Letterboxd was unlinked and Trakt with it. An id is kept until the service
 * unlinked it, or until that account links Trakt anew, and nothing else of the member.
 */
export function queueTraktUnlink(accountId: string): void {
  getDb().prepare('INSERT OR IGNORE INTO traktboxd_unlinks_due (account_id) VALUES (?)').run(accountId);
}

/** The oldest first. */
export function listTraktUnlinksDue(): string[] {
  return getDb().prepare('SELECT account_id FROM traktboxd_unlinks_due ORDER BY queued_at, account_id').pluck().all() as string[];
}

export function forgetTraktUnlink(accountId: string): void {
  getDb().prepare('DELETE FROM traktboxd_unlinks_due WHERE account_id = ?').run(accountId);
}
