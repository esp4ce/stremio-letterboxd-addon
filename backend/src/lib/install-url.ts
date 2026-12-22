import { accessConfig, serverConfig } from '../config/index.js';
import { findGivenAddress, firstAddressState, giveAddress } from '../db/repositories/member-address.repository.js';
import { countAddress } from './access-counts.js';

/**
 * The install URL of the account: at the address it was given, or at its first one.
 *
 * A member whose first address is refused gets a new address here, once, and only when `mayIssue`
 * says a person on the site is asking (a human check that passed) for an account that is not a
 * Supporter's: a program that signs members in by itself keeps getting the retired one. While
 * retired addresses are only counted, none is given: what a member has installed stays what the
 * site shows.
 */
export function installUrlOf(userId: string, options: { mayIssue?: boolean } = {}): string {
  return `${serverConfig.publicUrl}/stremio/${issueAddress(userId, options.mayIssue === true)}/manifest.json`;
}

function issueAddress(userId: string, mayIssue: boolean): string {
  const given = findGivenAddress(userId);
  if (given) return given;
  if (!mayIssue || accessConfig.retiredAddresses !== 'refuse') return userId;
  const state = firstAddressState(userId);
  if (!state?.retired || state.spared) return userId;
  countAddress('issued');
  return giveAddress(userId);
}
