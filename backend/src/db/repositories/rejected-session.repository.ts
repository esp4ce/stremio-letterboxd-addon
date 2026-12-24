import { createHash } from 'node:crypto';
import { getDb } from '../index.js';
import type { User } from './user.repository.js';

/**
 * The sessions upstream rejected, kept so that a restart does not forget them. A rejection is that
 * of one stored token: it is kept with a digest of it, never the token, and is read against the
 * token the account holds at that moment. Whatever stores another token (a sign-in, Letterboxd
 * linked again, a renewal that changed it) ends it without having to know of it.
 */
const digestOf = (encryptedToken: string) => createHash('sha256').update(encryptedToken).digest('hex');

/** Upstream rejected this stored token: kept, unless the account no longer holds that very token. */
export function keepSessionRejection(userId: string, encryptedToken: string): void {
  getDb()
    .prepare(
      `INSERT OR REPLACE INTO rejected_sessions (user_id, token_digest)
       SELECT id, ? FROM users WHERE id = ? AND encrypted_refresh_token = ?`,
    )
    .run(digestOf(encryptedToken), userId, encryptedToken);
}

/** Whether upstream rejected the token the account holds, as it was read. */
export function isSessionRejectionKept(user: Pick<User, 'id' | 'encrypted_refresh_token'>): boolean {
  if (user.encrypted_refresh_token === null) return false;
  const digest = getDb().prepare('SELECT token_digest FROM rejected_sessions WHERE user_id = ?').pluck().get(user.id);
  return digest === digestOf(user.encrypted_refresh_token);
}

/** Upstream took the account's session: nothing is kept against it any more. */
export function forgetSessionRejection(userId: string): void {
  getDb().prepare('DELETE FROM rejected_sessions WHERE user_id = ?').run(userId);
}
