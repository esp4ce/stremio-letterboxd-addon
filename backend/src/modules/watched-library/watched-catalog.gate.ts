import { getEntitlement } from '../billing/billing.service.js';
import type { UserPreferences } from '../../db/repositories/user.repository.js';

/** On by default for a Supporter; a member who turned it off costs no Polar call. Fails closed. */
export async function isWatchedCatalogActive(userId: string, preferences: UserPreferences | null): Promise<boolean> {
  if (preferences?.catalogs?.watched === false) return false;
  return getEntitlement(userId);
}
