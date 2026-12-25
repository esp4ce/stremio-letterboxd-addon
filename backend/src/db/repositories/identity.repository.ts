import { getDb } from '../index.js';
import { dropUnwrittenFollowJobs } from './native-sync-job.repository.js';
import { forgetTraktRatings } from './traktboxd-rating.repository.js';
import { forgetTraktUnlink } from './trakt-unlink.repository.js';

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

/** Every platform account that signs a Stremboxd Account in: Letterboxd, then Stremio, then Nuvio. Never Trakt. */
export function listIdentitiesOfUser(userId: string): Identity[] {
  const rows = getDb()
    .prepare(`SELECT user_id, provider, provider_user_id FROM identities WHERE user_id = ? AND provider != 'trakt'
     ORDER BY CASE provider WHEN 'letterboxd' THEN 0 WHEN 'stremio' THEN 1 ELSE 2 END, created_at`)
    .all(userId) as Array<{ user_id: string; provider: IdentityProvider; provider_user_id: string }>;
  return rows.map((row) => ({ userId: row.user_id, provider: row.provider, providerUserId: row.provider_user_id }));
}

/**
 * Detaches the account's identity on a platform, unless it is the last one it signs in with: a
 * Stremboxd Account always keeps one, and Trakt signs nobody in, so it does not count. Checked and done in one statement. True when detached.
 */
export function unlinkIdentityUnlessLast(userId: string, provider: IdentityProvider): boolean {
  return (
    getDb()
      .prepare(
        `DELETE FROM identities WHERE user_id = ? AND provider = ?
         AND (SELECT COUNT(*) FROM identities WHERE user_id = ? AND provider != 'trakt') > 1`,
      )
      .run(userId, provider, userId).changes === 1
  );
}

/**
 * The Trakt account linked to a Stremboxd Account. It is a Linked Identity that signs nobody in,
 * so it is no IdentityProvider and is kept out of every reading above; the row holds no secret:
 * the Trakt key stays with the Traktboxd service.
 */
export function findTraktIdentityOfUser(userId: string): string | null {
  const id = getDb().prepare("SELECT provider_user_id FROM identities WHERE user_id = ? AND provider = 'trakt'").pluck().get(userId);
  return typeof id === 'string' ? id : null;
}

/** Detaches the Trakt account of a Stremboxd Account. Trakt signs nobody in, so it is never the last identity. True when one was detached. */
export function unlinkTraktIdentity(userId: string): boolean {
  return getDb().prepare("DELETE FROM identities WHERE user_id = ? AND provider = 'trakt'").run(userId).changes > 0;
}

/**
 * Attaches a Trakt account to a Stremboxd Account, unless another account holds it or this account
 * holds another one: checked and done in one transaction. Asking again for the same pair changes
 * nothing, and keeps what Follow handed over.
 */
export function claimTraktIdentity(userId: string, traktUserId: string): 'linked' | 'held-by-another-account' | 'another-trakt-account-linked' {
  const db = getDb();
  return db.transaction(() => {
    const holder = db.prepare("SELECT user_id FROM identities WHERE provider = 'trakt' AND provider_user_id = ?").pluck().get(traktUserId);
    if (holder !== undefined) return holder === userId ? 'linked' : 'held-by-another-account';
    if (findTraktIdentityOfUser(userId) !== null) return 'another-trakt-account-linked';
    // A new link starts afresh: a viewing Follow handed over under an earlier one, still unwritten
    // because its write failed as the member unlinked, is not written under this one.
    dropUnwrittenFollowJobs(userId);
    // Nor is anything kept of the Trakt ratings of an earlier one: the switch of a new link is off.
    forgetTraktRatings(userId);
    // And nothing is left to unlink of an earlier one: the Traktboxd service, which makes the link
    // and then says so here, holds the new one in its place. An unlink it could not be reached
    // for, still due under this account, would now undo the link just made.
    forgetTraktUnlink(userId);
    db.prepare("INSERT INTO identities (user_id, provider, provider_user_id) VALUES (?, 'trakt', ?)").run(userId, traktUserId);
    return 'linked';
  })();
}
