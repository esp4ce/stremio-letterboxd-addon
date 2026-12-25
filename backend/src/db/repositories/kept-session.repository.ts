import { createHash } from 'node:crypto';
import { getDb } from '../index.js';
import { decrypt, encrypt } from '../../lib/crypto.js';
import type { User } from './user.repository.js';

/**
 * The session upstream gave a member, kept so that a restart does not have it renewed. It is that
 * of one stored token: it is kept with a digest of it, and is read against the token the account
 * holds at that moment. Whatever stores another token (a sign-in, Letterboxd linked again, a
 * renewal that changed it) ends it without having to know of it.
 */
const digestOf = (encryptedToken: string) => createHash('sha256').update(encryptedToken).digest('hex');

/** Upstream gave this session for the token the account holds now: kept, encrypted, until it expires. */
export function keepSession(userId: string, session: string, expiresAt: number): void {
  const db = getDb();
  const stored = db.prepare('SELECT encrypted_refresh_token FROM users WHERE id = ?').pluck().get(userId);
  if (typeof stored !== 'string') return;
  db.prepare(
    `INSERT OR REPLACE INTO kept_sessions (user_id, token_digest, encrypted_session, expires_at)
     SELECT id, ?, ?, ? FROM users WHERE id = ? AND encrypted_refresh_token = ?`,
  ).run(digestOf(stored), encrypt(session), expiresAt, userId, stored);
}

/** The session kept for the token the account holds, as it was read; null when there is none. */
export function keptSessionOf(user: Pick<User, 'id' | 'encrypted_refresh_token'>): { session: string; expiresAt: number } | null {
  if (user.encrypted_refresh_token === null) return null;
  const row = getDb().prepare('SELECT token_digest, encrypted_session, expires_at FROM kept_sessions WHERE user_id = ?').get(user.id) as
    | { token_digest: string; encrypted_session: string; expires_at: number }
    | undefined;
  if (!row || row.token_digest !== digestOf(user.encrypted_refresh_token)) return null;
  return { session: decrypt(row.encrypted_session), expiresAt: row.expires_at };
}

/** The account's session is over: nothing of it is kept any more. */
export function forgetKeptSession(userId: string): void {
  getDb().prepare('DELETE FROM kept_sessions WHERE user_id = ?').run(userId);
}
