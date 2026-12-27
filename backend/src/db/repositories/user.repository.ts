import { getDb } from '../index.js';
import { encrypt, decrypt } from '../../lib/crypto.js';
import { linkIdentity, unlinkIdentityUnlessLast, type IdentityProvider } from './identity.repository.js';
import { dropUnwrittenJobs } from './native-sync-job.repository.js';

export interface UserPreferences {
  catalogs: { watchlist: boolean; diary: boolean; friends: boolean; popular: boolean; top250: boolean; likedFilms: boolean; recommended: boolean; watched?: boolean };
  ownLists: string[];
  externalLists: Array<{
    id: string;
    name: string;
    owner: string;
    filmCount: number;
  }>;
  externalWatchlists?: Array<{ username: string; displayName: string }>;
  contributors?: Array<{ t: 'd' | 'a' | 's'; id: string; name: string }>;
  showActions?: boolean;
  /** Per-action choices under the `showActions` master switch; missing keys use the defaults. */
  actions?: Partial<Record<'rate' | 'watched' | 'diary' | 'liked' | 'watchlist', boolean>>;
  showRatings?: boolean;
  showReviews?: boolean;
  catalogNames?: Record<string, string>;
  catalogOrder?: string[];
  sortVariants?: Record<string, string[]>;
  hideUnreleased?: boolean;
  hideNoHomeRelease?: boolean;
  /** Hide seen, by base catalog id (`letterboxd-watchlist`): the films the member has seen left out. */
  hideSeen?: Record<string, boolean>;
  search?: boolean;
  nativeSync?: boolean;
  timezone?: string;
  metadataLanguage?: string;
}

export interface User {
  id: string;
  /** null for a Stremboxd Account created from another Linked Identity (ADR 0006). */
  letterboxd_id: string | null;
  letterboxd_username: string | null;
  letterboxd_display_name: string | null;
  encrypted_refresh_token: string | null;
  tier: number;
  created_at: string;
  updated_at: string;
  last_login_at: string;
  token_expires_at: string | null;
  preferences: string | null;
  session_epoch: number;
  installed_at: string | null;
}

/** A Stremboxd Account with a Letterboxd identity: the only kind Letterboxd features serve. */
export type Member = User & { letterboxd_id: string; letterboxd_username: string };

export function isMember(user: User): user is Member {
  return user.letterboxd_id !== null && user.letterboxd_username !== null;
}

export interface CreateUserInput {
  letterboxdId: string;
  letterboxdUsername: string;
  letterboxdDisplayName?: string;
  refreshToken: string;
  tokenExpiresAt?: Date;
}

export interface UpdateUserInput {
  refreshToken?: string;
  tokenExpiresAt?: Date;
  letterboxdDisplayName?: string;
  preferences?: string;
}

/**
 * Every read of an account: its Letterboxd id comes from its Letterboxd identity (ADR 0006,
 * step 2). users.letterboxd_id is still written, as profile data, but no longer read.
 */
const SELECT_USER = `
  SELECT u.id, i.provider_user_id AS letterboxd_id, u.letterboxd_username, u.letterboxd_display_name,
         u.encrypted_refresh_token, u.tier, u.created_at, u.updated_at, u.last_login_at, u.token_expires_at,
         u.preferences, u.session_epoch, u.installed_at
  FROM users u
  LEFT JOIN identities i ON i.user_id = u.id AND i.provider = 'letterboxd'`;

export function findUserById(id: string): User | null {
  return (getDb().prepare(`${SELECT_USER} WHERE u.id = ?`).get(id) as User) ?? null;
}

/** The account, only if it has a Letterboxd identity; null otherwise. */
export function findMemberById(id: string): Member | null {
  const user = findUserById(id);
  return user && isMember(user) ? user : null;
}

/** The account this Letterboxd id signs in to, found by its Letterboxd identity. */
export function findUserByLetterboxdId(letterboxdId: string): Member | null {
  const user = getDb().prepare(`${SELECT_USER} WHERE i.provider_user_id = ?`).get(letterboxdId) as User | undefined;
  return user && isMember(user) ? user : null;
}

export function findUserByLetterboxdUsername(username: string): Member | null {
  const user = getDb()
    .prepare(`${SELECT_USER} WHERE u.letterboxd_username = ? AND i.provider_user_id IS NOT NULL`)
    .get(username) as User | undefined;
  return user && isMember(user) ? user : null;
}

export function createUser(input: CreateUserInput): Member {
  const db = getDb();
  const encryptedToken = encrypt(input.refreshToken);

  const stmt = db.prepare(`
    INSERT INTO users (
      letterboxd_id,
      letterboxd_username,
      letterboxd_display_name,
      encrypted_refresh_token,
      token_expires_at
    ) VALUES (?, ?, ?, ?, ?)
    RETURNING *
  `);

  return db.transaction(() => {
    const user = stmt.get(
      input.letterboxdId,
      input.letterboxdUsername,
      input.letterboxdDisplayName ?? null,
      encryptedToken,
      input.tokenExpiresAt?.toISOString() ?? null
    ) as Member;
    linkIdentity(user.id, 'letterboxd', input.letterboxdId);
    return findMemberById(user.id)!;
  })();
}

/**
 * Creates a Stremboxd Account from a Linked Identity other than Letterboxd: the
 * account has no Letterboxd id, and gets no Letterboxd feature until one is linked.
 */
export function createAccountWithIdentity(provider: Exclude<IdentityProvider, 'letterboxd'>, providerUserId: string): User {
  const db = getDb();
  return db.transaction(() => {
    const { id } = db.prepare('INSERT INTO users DEFAULT VALUES RETURNING id').get() as { id: string };
    linkIdentity(id, provider, providerUserId);
    return findUserById(id)!;
  })();
}

/** Marks an account just created on Unseen, for its conversion to Supporter (see getUnseenConversion). */
export function markCreatedOnUnseen(userId: string): void {
  getDb().prepare("UPDATE users SET created_via = 'unseen' WHERE id = ?").run(userId);
}

/** Keeps the site of the checkout just opened for this account: 'stremboxd', 'unseen' or 'traktboxd'. */
export function markCheckoutOpened(userId: string, site: string): void {
  getDb().prepare('UPDATE users SET last_checkout_site = ? WHERE id = ?').run(site, userId);
}

/**
 * Keeps the first time supporter access was seen on this account, and the site of the last
 * checkout opened for it until then (unknown when none was kept); later calls change nothing.
 */
export function markSupporterSeen(userId: string, at: Date): void {
  getDb()
    .prepare('UPDATE users SET supporter_since = ?, supporter_site = last_checkout_site WHERE id = ? AND supporter_since IS NULL')
    .run(at.toISOString(), userId);
}

/** Whether supporter access was ever seen on this account. Says nothing of today: see markSupporterSeen. */
export function wasSeenSupporter(userId: string): boolean {
  return getDb().prepare('SELECT 1 FROM users WHERE id = ? AND supporter_since IS NOT NULL').get(userId) !== undefined;
}

/**
 * Links a Letterboxd account no Stremboxd Account holds yet to this account (born from Stremio or
 * Nuvio): it keeps its id, so its Polar customer and its sessions stay as they are. A viewing
 * still unwritten from before, because its write failed as an earlier Letterboxd account was
 * unlinked, is not written to this one.
 */
export function attachLetterboxd(userId: string, input: CreateUserInput): Member {
  const db = getDb();
  return db.transaction(() => {
    db.prepare(`
      UPDATE users
      SET letterboxd_id = ?, letterboxd_username = ?, letterboxd_display_name = ?, encrypted_refresh_token = ?,
          token_expires_at = ?, tier = 2, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      input.letterboxdId,
      input.letterboxdUsername,
      input.letterboxdDisplayName ?? null,
      encrypt(input.refreshToken),
      input.tokenExpiresAt?.toISOString() ?? null,
      userId
    );
    linkIdentity(userId, 'letterboxd', input.letterboxdId);
    dropUnwrittenJobs(userId);
    return findMemberById(userId)!;
  })();
}

export function updateUser(id: string, input: UpdateUserInput): User | null {
  const db = getDb();
  const updates: string[] = [];
  const values: unknown[] = [];

  if (input.refreshToken !== undefined) {
    updates.push('encrypted_refresh_token = ?');
    values.push(encrypt(input.refreshToken));
  }

  if (input.tokenExpiresAt !== undefined) {
    updates.push('token_expires_at = ?');
    values.push(input.tokenExpiresAt.toISOString());
  }

  if (input.letterboxdDisplayName !== undefined) {
    updates.push('letterboxd_display_name = ?');
    values.push(input.letterboxdDisplayName);
  }

  if (input.preferences !== undefined) {
    updates.push('preferences = ?');
    values.push(input.preferences);
  }

  if (updates.length === 0) {
    return findUserById(id);
  }

  updates.push("updated_at = datetime('now')");
  values.push(id);

  db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...values);
  return findUserById(id);
}

export function updateLastLogin(id: string): void {
  const db = getDb();
  db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(
    id
  );
}

export function getDecryptedRefreshToken(user: User): string {
  if (!user.encrypted_refresh_token) {
    throw new Error('User has no refresh token (Tier 1 user)');
  }
  return decrypt(user.encrypted_refresh_token);
}

export function upsertTier1User(letterboxdId: string, username: string, displayName?: string): Member {
  const db = getDb();
  const existing = findUserByLetterboxdId(letterboxdId);
  if (existing) {
    // Upgrade to Tier 2 if they already have a refresh token; otherwise just update display name
    if (existing.tier === 1) {
      db.prepare("UPDATE users SET letterboxd_display_name = ?, updated_at = datetime('now') WHERE id = ?")
        .run(displayName ?? null, existing.id);
    }
    return findMemberById(existing.id) ?? existing;
  }
  return db.transaction(() => {
    const user = db.prepare(`
      INSERT INTO users (letterboxd_id, letterboxd_username, letterboxd_display_name, encrypted_refresh_token, tier)
      VALUES (?, ?, ?, NULL, 1)
      RETURNING *
    `).get(letterboxdId, username, displayName ?? null) as Member;
    linkIdentity(user.id, 'letterboxd', letterboxdId);
    return findMemberById(user.id)!;
  })();
}

export function upsertUser(input: CreateUserInput): Member {
  const db = getDb();
  const existing = findUserByLetterboxdId(input.letterboxdId);

  if (existing) {
    updateLastLogin(existing.id);
    // Upgrade Tier 1 → Tier 2 when user authenticates with password
    // An install recorded while the account only gave a username is dropped: the member installs
    // again, from their own address, and that install is seen and counted as any other.
    if (existing.tier === 1) {
      db.prepare('UPDATE users SET tier = 2, installed_at = NULL WHERE id = ?').run(existing.id);
    }
    const updated = updateUser(existing.id, {
      refreshToken: input.refreshToken,
      tokenExpiresAt: input.tokenExpiresAt,
      letterboxdDisplayName: input.letterboxdDisplayName,
    });
    return updated && isMember(updated) ? updated : existing;
  }

  return createUser(input);
}

export function getUserPreferences(user: User): UserPreferences | null {
  if (!user.preferences) return null;
  try {
    return JSON.parse(user.preferences) as UserPreferences;
  } catch {
    return null;
  }
}

/**
 * Keeps the timezone a member's browser gave, for a member who has none: one already recorded is
 * never replaced, and one saved in the preferences always wins over it (see findTimeZone).
 */
export function recordTimeZoneIfNone(id: string, timeZone: string): void {
  getDb().prepare('UPDATE users SET timezone = ? WHERE id = ? AND timezone IS NULL').run(timeZone, id);
}

/** The timezone a member's Diary Entries are dated in: the one of their preferences, else the one their browser gave; null when none is known. */
export function findTimeZone(user: User): string | null {
  const chosen = getUserPreferences(user)?.timezone;
  if (chosen) return chosen;
  const recorded = getDb().prepare('SELECT timezone FROM users WHERE id = ?').pluck().get(user.id);
  return typeof recorded === 'string' ? recorded : null;
}

/**
 * Invalidates every session token issued so far for this user.
 * Used on sign-out, and available to drop sessions on every device at once.
 */
export function revokeUserSessions(id: string): void {
  const db = getDb();
  db.prepare("UPDATE users SET session_epoch = ?, updated_at = datetime('now') WHERE id = ?")
    .run(Math.floor(Date.now() / 1000), id);
}

/** True only on the first call per user, so constant manifest refetches count as a single install. */
export function markInstalled(id: string): boolean {
  const db = getDb();
  return db.prepare("UPDATE users SET installed_at = datetime('now') WHERE id = ? AND installed_at IS NULL").run(id).changes === 1;
}

export function updateUserPreferences(
  id: string,
  prefs: UserPreferences
): User | null {
  return updateUser(id, { preferences: JSON.stringify(prefs) });
}

/**
 * Unlinks Letterboxd from the account, unless it is its last identity: the account keeps its id
 * (its Stremboxd install URL then serves an account without Letterboxd), and its Letterboxd
 * profile and encrypted token are erased. What was read of that Letterboxd account goes in the same
 * write: its Watched Library, where the reading of it stood, what was kept against its session, and the session upstream gave it.
 * The viewings that waited to be written to it go too: none is written to a Letterboxd account
 * linked later, which starts from nothing. True when unlinked.
 */
export function detachLetterboxd(userId: string): boolean {
  const db = getDb();
  return db.transaction(() => {
    if (!unlinkIdentityUnlessLast(userId, 'letterboxd')) return false;
    db.prepare(`
      UPDATE users
      SET letterboxd_id = NULL, letterboxd_username = NULL, letterboxd_display_name = NULL,
          encrypted_refresh_token = NULL, token_expires_at = NULL, updated_at = datetime('now')
      WHERE id = ?
    `).run(userId);
    db.prepare('DELETE FROM watched_films WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM watched_libraries WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM rejected_sessions WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM kept_sessions WHERE user_id = ?').run(userId);
    dropUnwrittenJobs(userId);
    // The films whose Rating was written from Trakt were written to this Letterboxd account, and no other.
    db.prepare('DELETE FROM traktboxd_ratings WHERE user_id = ?').run(userId);
    return true;
  })();
}

/**
 * The Letterboxd account the Stremboxd Account holds at this moment, if any, and whether it still
 * holds a given one: no longer once it was unlinked, or another one linked in its place. Whatever was asked of upstream for a Letterboxd account is
 * stored, in the database or in memory, only while this holds: an answer that comes after the
 * unlinking is dropped.
 */
export function letterboxdIdHeldBy(userId: string): string | null {
  return (getDb().prepare('SELECT letterboxd_id FROM users WHERE id = ?').pluck().get(userId) as string | null | undefined) ?? null;
}

export function holdsLetterboxd(userId: string, letterboxdId: string): boolean {
  return getDb().prepare('SELECT 1 FROM users WHERE id = ? AND letterboxd_id = ?').pluck().get(userId, letterboxdId) === 1;
}

/**
 * Deletes the account and, by cascade, everything kept for it: identities, preferences, stored
 * catalogs, Watched Library, Native Sync jobs and the ids of the accounts merged into it. Its
 * sessions end with it.
 */
export function deleteUser(userId: string): void {
  getDb().prepare('DELETE FROM users WHERE id = ?').run(userId);
}
