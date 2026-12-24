import { absorbAccount, IdentityConflictError } from '../../db/repositories/account-merge.repository.js';
import { findIdentity, findIdentityOfUser, linkIdentity, type IdentityProvider } from '../../db/repositories/identity.repository.js';
import {
  attachLetterboxd,
  createAccountWithIdentity,
  findUserById,
  findUserByLetterboxdId,
  isMember,
  markCreatedOnUnseen,
  updateLastLogin,
  type Member,
  type User,
} from '../../db/repositories/user.repository.js';
import { resumeWatchedLibrary } from '../../db/repositories/watched-library.repository.js';
import { createChildLogger } from '../../lib/logger.js';
import { letterboxdInputOf, recordLetterboxdSignIn, type LetterboxdSignIn } from '../auth/auth.service.js';
import { forgetEntitlement, getEntitlementStatus } from '../billing/billing.service.js';
import { traktboxdWaits } from '../traktboxd/traktboxd-client.js';
import { unlinkTraktKeptAsDue } from '../traktboxd/trakt-unlinks-due.js';

const logger = createChildLogger('account-link');

export type AccountLinkErrorCode = 'MERGE_NEEDS_SUPPORT' | 'SUPPORTER_ACCESS_UNKNOWN' | 'LETTERBOXD_ALREADY_LINKED' | 'IDENTITY_CONFLICT';

/** A link the member asked for that cannot be made as is; nothing was changed. */
export class AccountLinkError extends Error {
  constructor(readonly code: AccountLinkErrorCode) {
    super(`Account link refused: ${code}`);
    this.name = 'AccountLinkError';
  }
}

/**
 * Merges an account without Letterboxd into the Letterboxd account, which always survives: its id
 * is in the member's Stremboxd install URL, and it holds their preferences and Watched Library.
 * Supporter access is kept whichever account holds it (the absorbed id stays readable in Polar).
 * Two Supporters are never merged automatically: two subscriptions need a person to sort out.
 * Trakt on the account that goes is unlinked with the merge (see absorbAccount); the Traktboxd
 * service is asked at once, for a few seconds: one that cannot be reached, or does not answer,
 * never stops a merge, and is asked again afterwards (see finishTraktUnlinks).
 * Logs carry no account id.
 */
async function mergeIntoLetterboxdAccount(letterboxdAccountId: string, otherAccountId: string): Promise<void> {
  const [survivor, absorbed] = await Promise.all([
    getEntitlementStatus(letterboxdAccountId, { fresh: true }),
    getEntitlementStatus(otherAccountId, { fresh: true }),
  ]);
  if (!survivor.trustworthy || !absorbed.trustworthy) throw new AccountLinkError('SUPPORTER_ACCESS_UNKNOWN');
  if (survivor.entitled && absorbed.entitled) {
    logger.warn('Account merge refused: both accounts are Supporters');
    throw new AccountLinkError('MERGE_NEEDS_SUPPORT');
  }

  let traktIds: string[];
  try {
    traktIds = absorbAccount(letterboxdAccountId, otherAccountId);
  } catch (error) {
    if (error instanceof IdentityConflictError) throw new AccountLinkError('IDENTITY_CONFLICT');
    throw error;
  }
  forgetEntitlement(letterboxdAccountId);
  forgetEntitlement(otherAccountId);
  // Asked now that the merge is made, and not for long: the member waits on a page.
  if (traktIds.length > 0) await unlinkTraktKeptAsDue(traktIds, traktboxdWaits.unlinkWithMerge);
  logger.info({ supporterWasMerged: absorbed.entitled, ...(traktIds.length > 0 && { trakt: true }) }, 'Accounts merged');
}

/**
 * Links the Letterboxd account `letterboxdAccount` (already a Stremboxd Account) to the account
 * signed in to Unseen. Returns the account the member is signed in to afterwards.
 */
export async function linkLetterboxdAccount(sessionUser: User, letterboxdAccount: Member): Promise<User> {
  if (sessionUser.id === letterboxdAccount.id) return letterboxdAccount;
  if (isMember(sessionUser)) throw new AccountLinkError('LETTERBOXD_ALREADY_LINKED');
  await mergeIntoLetterboxdAccount(letterboxdAccount.id, sessionUser.id);
  return findUserById(letterboxdAccount.id)!;
}

/**
 * Links the Letterboxd account a password sign-in proved to the account signed in to Unseen: added
 * to it when no Stremboxd Account holds it yet, merged otherwise.
 */
export async function linkLetterboxdSignIn(sessionUser: User, signIn: LetterboxdSignIn): Promise<User> {
  const holder = findUserByLetterboxdId(signIn.member.id);
  if (!holder) {
    if (isMember(sessionUser)) throw new AccountLinkError('LETTERBOXD_ALREADY_LINKED');
    const attached = attachLetterboxd(sessionUser.id, letterboxdInputOf(signIn));
    // A session is stored anew, as by any sign-in: a Watched Library an earlier one's rejection paused is read again.
    resumeWatchedLibrary(sessionUser.id);
    return attached;
  }
  return linkLetterboxdAccount(sessionUser, recordLetterboxdSignIn(signIn));
}

/**
 * The Stremboxd Account a Letterboxd password sign-in on Unseen lands on: with an Unseen session
 * open, the Letterboxd account is linked to it; otherwise the member is signed in to that
 * Letterboxd account's own Stremboxd Account, created on Unseen when Stremboxd did not know it.
 */
export async function signInWithLetterboxd(signIn: LetterboxdSignIn, sessionUser: User | null): Promise<User> {
  if (sessionUser) return linkLetterboxdSignIn(sessionUser, signIn);
  const isNew = !findUserByLetterboxdId(signIn.member.id);
  const user = recordLetterboxdSignIn(signIn);
  if (isNew) markCreatedOnUnseen(user.id);
  return user;
}

/**
 * The Stremboxd Account a Stremio or Nuvio account signs in to. With an Unseen session open, a new
 * platform account joins the signed-in account (one per platform), and an account held elsewhere
 * merges with it when exactly one of the two has Letterboxd. Otherwise the member is signed in to
 * that platform account's own Stremboxd Account, created on first link.
 */
export async function signInWithPlatform(
  provider: Exclude<IdentityProvider, 'letterboxd'>,
  providerUserId: string,
  sessionUser: User | null,
): Promise<User> {
  const identity = findIdentity(provider, providerUserId);
  const holder = identity ? findUserById(identity.userId) : null;

  if (!holder) {
    if (sessionUser && !findIdentityOfUser(sessionUser.id, provider)) {
      linkIdentity(sessionUser.id, provider, providerUserId);
      return sessionUser;
    }
    const created = createAccountWithIdentity(provider, providerUserId);
    markCreatedOnUnseen(created.id);
    return created;
  }

  if (sessionUser && sessionUser.id !== holder.id && isMember(sessionUser) !== isMember(holder)) {
    const [letterboxdAccount, other] = isMember(sessionUser) ? [sessionUser, holder] : [holder, sessionUser];
    await mergeIntoLetterboxdAccount(letterboxdAccount.id, other.id);
    return findUserById(letterboxdAccount.id)!;
  }
  updateLastLogin(holder.id);
  return holder;
}
