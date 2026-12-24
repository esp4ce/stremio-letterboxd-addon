import {
  findIdentityOfUser,
  findTraktIdentityOfUser,
  listIdentitiesOfUser,
  unlinkIdentityUnlessLast,
  unlinkTraktIdentity,
  type IdentityProvider,
} from '../../db/repositories/identity.repository.js';
import { deleteUser, detachLetterboxd, findUserById, type User } from '../../db/repositories/user.repository.js';
import { listAbsorbedIds } from '../../db/repositories/account-merge.repository.js';
import { invalidateUserCatalogs, userClientCache, watchedImdbCache } from '../../lib/cache.js';
import { createChildLogger } from '../../lib/logger.js';
import { forgetEntitlement } from '../billing/billing.service.js';
import { forgetNuvioAccount, forgetStremioMember } from '../unseen/relay-client.js';
import { TraktboxdUnavailableError, traktboxdWaits, unlinkTrakt } from '../traktboxd/traktboxd-client.js';
import { forgetCatchUpReadingsOf } from '../traktboxd/catch-up-reading.js';
import { stopCatchUpRunOfLetterboxd } from '../traktboxd/catch-up-run.js';
import { traktKeyIdsOf } from '../traktboxd/trakt-unlinks-due.js';
import { forgetTraktUnlink, queueTraktUnlink } from '../../db/repositories/trakt-unlink.repository.js';
import { dropUnwrittenFollowJobs } from '../../db/repositories/native-sync-job.repository.js';
import { getDb } from '../../db/index.js';

const logger = createChildLogger('account');

export type AccountChangeErrorCode = 'NOT_LINKED' | 'LAST_IDENTITY' | 'RESTORE_FAILED' | 'RELAY_UNAVAILABLE';

/** An unlink or a deletion the member asked for that was not made; nothing of the account changed. */
export class AccountChangeError extends Error {
  constructor(readonly code: AccountChangeErrorCode) {
    super(`Account change refused: ${code}`);
    this.name = 'AccountChangeError';
  }
}

/**
 * Stremio leaves Unseen: the relay restores the member's addons, then forgets their key and
 * Library Mirror. When the Restore fails the relay forgets nothing, and nothing changes here,
 * unless Stremio no longer takes the key: nothing can be restored with it, so the relay forgets
 * the member all the same (esp4ce/unseen-core#43).
 */
async function leaveUnseenOnStremio(stremioUserId: string): Promise<void> {
  try {
    await forgetStremioMember(stremioUserId);
  } catch {
    throw new AccountChangeError('RESTORE_FAILED');
  }
}

/** Nuvio leaves Unseen: the relay restores what it changed in the member's Nuvio, then forgets the session. */
async function leaveUnseenOnNuvio(nuvioUserId: string): Promise<void> {
  try {
    await forgetNuvioAccount(nuvioUserId);
  } catch {
    throw new AccountChangeError('RESTORE_FAILED');
  }
}

/**
 * Trakt leaves with the account, or with its Letterboxd: under each of these ids, the Traktboxd
 * service revokes the Trakt key it holds and deletes all it keeps. Returns the ids still due: from
 * the first the service could not be reached for, the rest are not waited for in turn. That never
 * stops a deletion, nor Letterboxd from being unlinked. `withinMs`: how long the service is waited
 * for in all, when the member is not to wait as long as an unlinking usually may take; the ids
 * that time did not reach are still due.
 */
async function unlinkTraktWhereReached(ids: string[], withinMs?: number): Promise<string[]> {
  const until = withinMs === undefined ? null : Date.now() + withinMs;
  for (const [index, id] of ids.entries()) {
    const left = until === null ? undefined : until - Date.now();
    if (left !== undefined && left <= 0) return ids.slice(index);
    try {
      await unlinkTrakt(id, left);
    } catch (error) {
      if (!(error instanceof TraktboxdUnavailableError)) throw error;
      return ids.slice(index);
    }
  }
  return [];
}

/**
 * What is kept in memory of the account's Letterboxd data: its client, its catalogs, and what was
 * being read of it for a Catch-Up preview. And a Catch-Up run approved for that Letterboxd account
 * is stopped: it is never written to another one.
 */
function forgetLetterboxdData(userId: string): void {
  userClientCache.delete(userId);
  watchedImdbCache.delete(userId);
  invalidateUserCatalogs(userId);
  forgetCatchUpReadingsOf(userId);
  stopCatchUpRunOfLetterboxd(userId);
}

/**
 * Letterboxd leaves the account, and Trakt with it: Trakt only joins an account that holds
 * Letterboxd, and nothing read from it can be written once Letterboxd is gone. In one write:
 * Letterboxd is detached, the Trakt Linked Identity leaves, what Follow handed over and is not
 * written yet is dropped, and each id the Traktboxd service may hold a Trakt key under is kept
 * for it to be asked to unlink. Null, and nothing changed, when Letterboxd is the last identity.
 * Otherwise the ids kept: none for an account that had not linked Trakt.
 */
function detachLetterboxdWithTrakt(userId: string): string[] | null {
  return getDb().transaction(() => {
    const traktIds = findTraktIdentityOfUser(userId) !== null ? traktKeyIdsOf(userId) : [];
    if (!detachLetterboxd(userId)) return null;
    if (traktIds.length === 0) return traktIds;
    unlinkTraktIdentity(userId);
    dropUnwrittenFollowJobs(userId);
    for (const id of traktIds) queueTraktUnlink(id);
    return traktIds;
  })();
}

/**
 * Unlinks one Linked Identity from the member's Stremboxd Account; never the last one, which they
 * delete the account to be rid of. Stremio leaves Unseen first (Restore, then the relay forgets
 * it); Nuvio's session is forgotten by the relay; Letterboxd is detached with its token, and
 * Trakt is unlinked with it. A Traktboxd service that cannot be reached, or does not answer in a
 * few seconds, does not stop Letterboxd from being unlinked: it is asked again afterwards (see
 * finishTraktUnlinks). Returns the account
 * as it is afterwards. Logs carry no account id.
 */
export async function unlinkIdentity(user: User, provider: IdentityProvider): Promise<User> {
  const identity = findIdentityOfUser(user.id, provider);
  if (!identity) throw new AccountChangeError('NOT_LINKED');
  if (listIdentitiesOfUser(user.id).length <= 1) throw new AccountChangeError('LAST_IDENTITY');

  if (provider === 'stremio') await leaveUnseenOnStremio(identity.providerUserId);
  if (provider === 'nuvio') await leaveUnseenOnNuvio(identity.providerUserId);

  // Checked again as it is done: another identity may have been unlinked meanwhile.
  const traktIds = provider === 'letterboxd' ? detachLetterboxdWithTrakt(user.id) : null;
  const unlinked = provider === 'letterboxd' ? traktIds !== null : unlinkIdentityUnlessLast(user.id, provider);
  if (!unlinked) throw new AccountChangeError('LAST_IDENTITY');
  if (provider === 'letterboxd') forgetLetterboxdData(user.id);
  if (traktIds && traktIds.length > 0) {
    // Asked now that nothing can stop the unlink any more, and not for long: the member waits on
    // the page of their account. An id the service unlinked is no longer due; the others stay
    // kept, and are asked for again on the clock.
    const stillDue = new Set(await unlinkTraktWhereReached(traktIds, traktboxdWaits.unlinkWithLetterboxd));
    for (const id of traktIds) if (!stillDue.has(id)) forgetTraktUnlink(id);
  }
  logger.info({ provider, ...(traktIds && traktIds.length > 0 && { trakt: true }) }, 'Identity unlinked');
  return findUserById(user.id)!;
}

/**
 * Deletes the member's Stremboxd Account: Stremio leaves Unseen first (Restore, then the relay
 * forgets it), the relay forgets the Nuvio session, Trakt is unlinked by the Traktboxd service,
 * then the account goes with everything kept for it. When the Restore fails nothing is deleted,
 * unless Stremio no longer takes the key (see leaveUnseenOnStremio). A Traktboxd service that
 * cannot be reached stops nothing: it is asked again afterwards (see finishTraktUnlinks). A
 * subscription is not cancelled: the member cancels it themselves.
 */
export async function deleteAccount(user: User): Promise<void> {
  const stremio = findIdentityOfUser(user.id, 'stremio');
  const nuvio = findIdentityOfUser(user.id, 'nuvio');
  if (stremio) await leaveUnseenOnStremio(stremio.providerUserId);
  if (nuvio) await leaveUnseenOnNuvio(nuvio.providerUserId);
  // Trakt is unlinked once nothing can stop the deletion any more, and before the account goes.
  const unlinksDue = findTraktIdentityOfUser(user.id) !== null ? await unlinkTraktWhereReached(traktKeyIdsOf(user.id)) : [];

  const absorbed = listAbsorbedIds(user.id);
  // In one write: an account the service did not unlink is never deleted without its id being
  // kept for the service to be asked again.
  getDb().transaction(() => {
    for (const id of unlinksDue) queueTraktUnlink(id);
    deleteUser(user.id);
  })();
  forgetLetterboxdData(user.id);
  for (const id of [user.id, ...absorbed]) forgetEntitlement(id);
  logger.info({ stremio: Boolean(stremio), nuvio: Boolean(nuvio) }, 'Account deleted');
}
