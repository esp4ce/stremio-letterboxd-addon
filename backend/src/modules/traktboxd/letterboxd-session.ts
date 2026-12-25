import type { Member } from '../../db/repositories/user.repository.js';
import { findLibraryState } from '../../db/repositories/watched-library.repository.js';
import { isRenewalHeldBack, isSessionKnownRejected } from '../stremio/user-client.service.js';

/**
 * Whether the member's Letterboxd session is known to be expired, from what is already known here:
 * asking never renews a session, the service asks about every member again and again. True when no
 * session is stored, when upstream rejected the stored one, or while their Watched Library is
 * paused for it. A session that expired unnoticed is still reported as live: only a write finds out.
 */
export function letterboxdSessionExpired(member: Member): boolean {
  return member.encrypted_refresh_token === null || isSessionKnownRejected(member) || findLibraryState(member.id)?.sessionExpired === true;
}

/**
 * Whether a write for the member is not worth trying now, for a Catch-Up that takes a look every
 * hour: as above, except that a session upstream rejected holds a try back for the hour a renewal
 * is held back, and no longer. Past it the session is still told as expired, and the look tries
 * all the same: that try is the one renewal an hour there always was, and what finds out that
 * upstream takes the session again.
 */
export function letterboxdWriteNotWorthTrying(member: Member): boolean {
  return member.encrypted_refresh_token === null || isRenewalHeldBack(member) || findLibraryState(member.id)?.sessionExpired === true;
}
