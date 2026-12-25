import type { FastifyReply } from 'fastify';
import { signUserToken } from '../../lib/jwt.js';
import { ENTITLED_SESSION_TTL_SECONDS } from '../../lib/entitlement.js';
import { setUnseenSessionCookie } from '../../lib/session-cookie.js';
import { findTraktIdentityOfUser, listIdentitiesOfUser } from '../../db/repositories/identity.repository.js';
import type { User } from '../../db/repositories/user.repository.js';
import { getEntitlementStatus } from '../billing/billing.service.js';

/**
 * Signs the member in to Unseen: the same token and lifetime as a persistent Stremboxd session,
 * in the Unseen session cookie. The token is also returned for pages that still hold it in memory.
 */
export async function startUnseenSession(reply: FastifyReply, user: User): Promise<string> {
  const token = await signUserToken(
    { userId: user.id, letterboxdId: user.letterboxd_id, username: user.letterboxd_username },
    ENTITLED_SESSION_TTL_SECONDS,
  );
  setUnseenSessionCookie(reply, token);
  return token;
}

/**
 * The Stremboxd Account as the Accounts tab of either site shows it: providers only, never an
 * account id. Trakt signs nobody in and is no identity here: `traktLinked` says that the account
 * linked it, and is left out otherwise, so that a page warns before unlinking Letterboxd, which
 * unlinks Trakt with it.
 */
export async function accountView(user: User, options: { fresh?: boolean } = {}) {
  const identities = listIdentitiesOfUser(user.id).map(({ provider }) =>
    provider === 'letterboxd' && user.letterboxd_username ? { provider, username: user.letterboxd_username } : { provider },
  );
  const { entitled } = await getEntitlementStatus(user.id, options);
  return { identities, supporter: entitled, ...(findTraktIdentityOfUser(user.id) !== null && { traktLinked: true as const }) };
}
