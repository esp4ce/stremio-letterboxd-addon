import {
  findIdentityOfUser,
  findTraktIdentityOfUser,
  listIdentitiesOfUser,
  unlinkIdentityUnlessLast,
  type IdentityProvider,
} from '../../db/repositories/identity.repository.js';
import { deleteUser, detachLetterboxd, findUserById, type User } from '../../db/repositories/user.repository.js';
import { listAbsorbedIds } from '../../db/repositories/account-merge.repository.js';
import { invalidateUserCatalogs, userClientCache, watchedImdbCache } from '../../lib/cache.js';
import { createChildLogger } from '../../lib/logger.js';
import { forgetEntitlement } from '../billing/billing.service.js';
import { forgetNuvioAccount, forgetStremioMember } from '../unseen/relay-client.js';
import { TraktboxdUnavailableError, unlinkTrakt } from '../traktboxd/traktboxd-client.js';
import { forgetCatchUpReadingsOf } from '../traktboxd/catch-up-reading.js';
import { stopCatchUpRunOfLetterboxd } from '../traktboxd/catch-up-run.js';
import { traktKeyIdsOf } from '../traktboxd/trakt-unlinks-due.js';
import { queueTraktUnlink } from '../../db/repositories/trakt-unlink.repository.js';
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
 * Trakt leaves with the account: under each of these ids, the Traktboxd service revokes the Trakt
 * key it holds and deletes all it keeps. Returns the ids still due: from the first the service
 * could not be reached for, the rest are not waited for in turn. That never stops a deletion.
 */
async function unlinkTraktWhereReached(ids: string[]): Promise<string[]> {
  for (const [index, id] of ids.entries()) {
    try {
      await unlinkTrakt(id);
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
 * Unlinks one Linked Identity from the member's Stremboxd Account; never the last one, which they
 * delete the account to be rid of. Stremio leaves Unseen first (Restore, then the relay forgets
 * it); Nuvio's session is forgotten by the relay; Letterboxd is detached with its token. Returns
 * the account as it is afterwards. Logs carry no account id.
 */
export async function unlinkIdentity(user: User, provider: IdentityProvider): Promise<User> {
  const identity = findIdentityOfUser(user.id, provider);
  if (!identity) throw new AccountChangeError('NOT_LINKED');
  if (listIdentitiesOfUser(user.id).length <= 1) throw new AccountChangeError('LAST_IDENTITY');

  if (provider === 'stremio') await leaveUnseenOnStremio(identity.providerUserId);
  if (provider === 'nuvio') await leaveUnseenOnNuvio(identity.providerUserId);

  // Checked again as it is done: another identity may have been unlinked meanwhile.
  const unlinked = provider === 'letterboxd' ? detachLetterboxd(user.id) : unlinkIdentityUnlessLast(user.id, provider);
  if (!unlinked) throw new AccountChangeError('LAST_IDENTITY');
  if (provider === 'letterboxd') forgetLetterboxdData(user.id);
  logger.info({ provider }, 'Identity unlinked');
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
