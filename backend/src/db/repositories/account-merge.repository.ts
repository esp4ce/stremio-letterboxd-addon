import { getDb } from '../index.js';
import { findTraktIdentityOfUser, unlinkTraktIdentity } from './identity.repository.js';
import { queueTraktUnlink } from './trakt-unlink.repository.js';

/** Ids of the accounts merged into this one: Polar still knows their subscriptions by them. */
export function listAbsorbedIds(userId: string): string[] {
  const rows = getDb().prepare('SELECT absorbed_id FROM absorbed_accounts WHERE user_id = ? ORDER BY absorbed_at').all(userId) as Array<{
    absorbed_id: string;
  }>;
  return rows.map((row) => row.absorbed_id);
}

/** Thrown when both accounts hold an identity on the same platform: one account cannot hold two. */
export class IdentityConflictError extends Error {
  constructor() {
    super('Both accounts hold an identity on the same platform');
    this.name = 'IdentityConflictError';
  }
}

/**
 * Merges `absorbedId` into `survivorId`, in one transaction: the Linked Identities it signs in
 * with move over, its id is kept as absorbed (with any it had absorbed itself), and the account is
 * deleted, which ends its sessions. Only for an account without Letterboxd data of its own.
 *
 * Its Trakt Linked Identity does not move: it leaves, and Trakt is unlinked. The Traktboxd service
 * holds a Trakt key under the id of the account that linked it, and would go on working for an
 * account that is no more; the account that stays keeps the Trakt it linked itself, or links one
 * anew. So Trakt on both accounts is no conflict. Returns the ids the service may hold that key
 * under, kept in the same write for it to be asked to unlink: none for an account without Trakt.
 */
export function absorbAccount(survivorId: string, absorbedId: string): string[] {
  const db = getDb();
  return db.transaction(() => {
    const clash = db
      .prepare(
        `SELECT 1 FROM identities a JOIN identities s ON s.provider = a.provider AND s.user_id = ?
         WHERE a.user_id = ? AND a.provider != 'trakt' LIMIT 1`,
      )
      .get(survivorId, absorbedId);
    if (clash) throw new IdentityConflictError();

    // Read before the ids it had absorbed are handed to the account that stays, below.
    const traktIds = findTraktIdentityOfUser(absorbedId) !== null ? [absorbedId, ...listAbsorbedIds(absorbedId)] : [];
    if (traktIds.length > 0) {
      unlinkTraktIdentity(absorbedId);
      for (const id of traktIds) queueTraktUnlink(id);
    }

    db.prepare('UPDATE identities SET user_id = ? WHERE user_id = ?').run(survivorId, absorbedId);
    db.prepare('UPDATE absorbed_accounts SET user_id = ? WHERE user_id = ?').run(survivorId, absorbedId);
    db.prepare('INSERT INTO absorbed_accounts (absorbed_id, user_id) VALUES (?, ?)').run(absorbedId, survivorId);
    db.prepare('DELETE FROM users WHERE id = ?').run(absorbedId);
    return traktIds;
  })();
}
