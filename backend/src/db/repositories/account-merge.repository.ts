import { getDb } from '../index.js';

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
 * Merges `absorbedId` into `survivorId`, in one transaction: its Linked Identities move over, its
 * id is kept as absorbed (with any it had absorbed itself), and the account is deleted, which
 * ends its sessions. Only for an account without Letterboxd data of its own.
 */
export function absorbAccount(survivorId: string, absorbedId: string): void {
  const db = getDb();
  db.transaction(() => {
    const clash = db
      .prepare(
        `SELECT 1 FROM identities a JOIN identities s ON s.provider = a.provider AND s.user_id = ?
         WHERE a.user_id = ? LIMIT 1`,
      )
      .get(survivorId, absorbedId);
    if (clash) throw new IdentityConflictError();

    db.prepare('UPDATE identities SET user_id = ? WHERE user_id = ?').run(survivorId, absorbedId);
    db.prepare('UPDATE absorbed_accounts SET user_id = ? WHERE user_id = ?').run(survivorId, absorbedId);
    db.prepare('INSERT INTO absorbed_accounts (absorbed_id, user_id) VALUES (?, ?)').run(absorbedId, survivorId);
    db.prepare('DELETE FROM users WHERE id = ?').run(absorbedId);
  })();
}
