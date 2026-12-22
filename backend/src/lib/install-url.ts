import { accessConfig, serverConfig } from '../config/index.js';
import { findGivenAddress, firstAddressState, giveAddress } from '../db/repositories/member-address.repository.js';
import { countAddress } from './access-counts.js';

/**
 * The install URL of the account. A member whose first address is retired gets a new address
 * here, once, and only when `mayIssue` says a person on the site is asking (a human check that
 * passed): a program that signs members in by itself keeps getting the retired one.
 */
export function installUrlOf(userId: string, options: { mayIssue?: boolean } = {}): string {
  return `${serverConfig.publicUrl}/stremio/${issueAddress(userId, options.mayIssue === true)}/manifest.json`;
}

function issueAddress(userId: string, mayIssue: boolean): string {
  const given = findGivenAddress(userId);
  if (given) return given;
  if (!mayIssue || accessConfig.retiredAddresses === 'off' || !firstAddressState(userId)?.retired) return userId;
  countAddress('issued');
  return giveAddress(userId);
}
