import { findIdentityOfUser } from '../../db/repositories/identity.repository.js';
import { findMemberById, getUserPreferences } from '../../db/repositories/user.repository.js';
import { installUrlOf } from '../../lib/install-url.js';
import { checkStremioProfiles } from '../unseen/relay-client.js';

/** A member's Stremio Profiles are checked this often at most, however many events arrive. */
export const PROFILE_CHECK_EVERY_MS = 15 * 60 * 1000;
/** Members remembered at once; beyond it the oldest are dropped, and checked again a little early. */
const MAX_REMEMBERED = 10_000;

/** When each member's profiles were last checked (ms). */
const lastChecks = new Map<string, number>();

/**
 * A new Stremio Profile copies the Main Profile's addons, Native Sync included (ADR 0007): when a
 * Player or Library Event arrives for a member, the relay is asked to turn it off on the profiles
 * where they did not turn it on. Only for a member whose Stremio is linked through the relay, at
 * most once per 15 minutes. The event never waits for it and never fails because of it.
 */
export function requestProfileCheck(userId: string, now: number = Date.now()): void {
  try {
    const last = lastChecks.get(userId);
    if (last !== undefined && now - last < PROFILE_CHECK_EVERY_MS) return;
    const stremioUserId = findIdentityOfUser(userId, 'stremio')?.providerUserId;
    if (!stremioUserId) return;

    lastChecks.delete(userId);
    lastChecks.set(userId, now);
    if (lastChecks.size > MAX_REMEMBERED) lastChecks.delete(lastChecks.keys().next().value!);

    const user = findMemberById(userId);
    const choices = user ? getUserPreferences(user)?.nativeSyncProfiles : undefined;
    // A check that failed is not tried again before the next window: the relay may be down.
    void checkStremioProfiles(stremioUserId, installUrlOf(userId), choices).catch(() => undefined);
  } catch {
    // Never an error of ours on an event.
  }
}

/** For tests: forgets every check made. */
export function resetProfileChecks(): void {
  lastChecks.clear();
}
