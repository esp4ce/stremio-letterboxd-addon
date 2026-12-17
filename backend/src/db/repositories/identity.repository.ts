import { getDb } from '../index.js';

/** A platform whose account can sign a member in to their Stremboxd Account. */
export type IdentityProvider = 'letterboxd' | 'stremio' | 'nuvio';

/** An account on another platform attached to a Stremboxd Account (ADR 0006). */
export interface Identity {
  userId: string;
  provider: IdentityProvider;
  providerUserId: string;
}

export function findIdentity(provider: IdentityProvider, providerUserId: string): Identity | null {
  const row = getDb()
    .prepare('SELECT user_id, provider, provider_user_id FROM identities WHERE provider = ? AND provider_user_id = ?')
    .get(provider, providerUserId) as { user_id: string; provider: IdentityProvider; provider_user_id: string } | undefined;
  return row ? { userId: row.user_id, provider: row.provider, providerUserId: row.provider_user_id } : null;
}

/** The account a Stremboxd Account has linked on a platform, if any. */
export function findIdentityOfUser(userId: string, provider: IdentityProvider): Identity | null {
  const row = getDb()
    .prepare('SELECT user_id, provider, provider_user_id FROM identities WHERE user_id = ? AND provider = ?')
    .get(userId, provider) as { user_id: string; provider: IdentityProvider; provider_user_id: string } | undefined;
  return row ? { userId: row.user_id, provider: row.provider, providerUserId: row.provider_user_id } : null;
}

/** Attaches a platform account to a Stremboxd Account; throws if that account is already attached. */
export function linkIdentity(userId: string, provider: IdentityProvider, providerUserId: string): void {
  getDb()
    .prepare('INSERT INTO identities (user_id, provider, provider_user_id) VALUES (?, ?, ?)')
    .run(userId, provider, providerUserId);
}

/** Every platform account linked to a Stremboxd Account: Letterboxd, then Stremio, then Nuvio. */
export function listIdentitiesOfUser(userId: string): Identity[] {
  const rows = getDb()
    .prepare(`SELECT user_id, provider, provider_user_id FROM identities WHERE user_id = ?
     ORDER BY CASE provider WHEN 'letterboxd' THEN 0 WHEN 'stremio' THEN 1 ELSE 2 END, created_at`)
    .all(userId) as Array<{ user_id: string; provider: IdentityProvider; provider_user_id: string }>;
  return rows.map((row) => ({ userId: row.user_id, provider: row.provider, providerUserId: row.provider_user_id }));
}

/**
 * Detaches the account's identity on a platform, unless it is the account's last one: a Stremboxd
 * Account always keeps one to sign in with. Checked and done in one statement. True when detached.
 */
export function unlinkIdentityUnlessLast(userId: string, provider: IdentityProvider): boolean {
  return (
    getDb()
      .prepare(
        `DELETE FROM identities WHERE user_id = ? AND provider = ?
         AND (SELECT COUNT(*) FROM identities WHERE user_id = ?) > 1`,
      )
      .run(userId, provider, userId).changes === 1
  );
}
