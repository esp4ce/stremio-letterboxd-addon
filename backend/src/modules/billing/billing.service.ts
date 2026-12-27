import { callTokenEndpoint } from '../../lib/token-endpoint.js';
import { createChildLogger } from '../../lib/logger.js';
import { refreshAccessToken, getCurrentUser } from '../letterboxd/letterboxd.client.js';
import { getDecryptedRefreshToken, markCheckoutOpened, markSupporterSeen, updateUser, type User } from '../../db/repositories/user.repository.js';
import { isFounderConfigured, isPolarConfigured } from '../../config/index.js';
import {
  billingSiteOf,
  countFounderSeatsSold,
  createCheckout,
  createPortalUrl,
  getCustomerState,
  type CheckoutOffer,
} from '../../lib/polar.js';
import { isFounder, isSupporter } from '../../lib/entitlement.js';
import { listAbsorbedIds } from '../../db/repositories/account-merge.repository.js';
import { createCache } from '../../lib/cache.js';

const logger = createChildLogger('billing-service');

/**
 * Best-effort email lookup for checkout prefill. Never throws: any failure
 * (revoked token, network error, missing email on the profile, etc.) just
 * means checkout proceeds without a prefilled email.
 */
async function fetchEmailBestEffort(user: User): Promise<string | undefined> {
  // An account born from Stremio or Nuvio has no Letterboxd profile to read it from.
  if (!user.encrypted_refresh_token) return undefined;
  try {
    const refreshToken = getDecryptedRefreshToken(user);
    const tokens = await callTokenEndpoint('refresh_token', () => refreshAccessToken(refreshToken));
    if (tokens.refresh_token !== refreshToken) {
      updateUser(user.id, {
        refreshToken: tokens.refresh_token,
        tokenExpiresAt: new Date(Date.now() + tokens.expires_in * 1000),
      });
    }
    const profile = await getCurrentUser(tokens.access_token);
    return profile.emailAddress;
  } catch (err) {
    logger.warn(
      { userId: user.id, reason: err instanceof Error ? err.message : 'unknown' },
      'Could not fetch email for checkout prefill, continuing without it',
    );
    return undefined;
  }
}

// ─── Checkout ──────────────────────────────────────────────────────────────

// ─── Founder ───────────────────────────────────────────────────────────────

export const FOUNDER_SEATS = 20;

export class FounderUnavailableError extends Error {
  readonly reason: 'not_configured' | 'sold_out';

  constructor(reason: 'not_configured' | 'sold_out') {
    super(`Founder offer unavailable: ${reason}`);
    this.name = 'FounderUnavailableError';
    this.reason = reason;
  }
}

/** Where Polar sends the member back to: Stremboxd's settings, Unseen's setup page, the Accounts tab of either, or the Traktboxd site: its home after a checkout, the account tab of the member's page after the portal. */
export type BillingReturn = 'configure' | 'unseen' | 'account' | 'unseen-account' | 'traktboxd' | 'traktboxd-account';

export async function startCheckout(user: User, offer: CheckoutOffer = 'supporter', returnTo: BillingReturn = 'configure'): Promise<string> {
  if (offer === 'founder') {
    if (!isFounderConfigured) throw new FounderUnavailableError('not_configured');
    // Checked here, not reserved: two checkouts opened at seat 19 can both complete,
    // and the extra seat is honoured (ADR 0003).
    if ((await countFounderSeatsSold()) >= FOUNDER_SEATS) throw new FounderUnavailableError('sold_out');
  }
  const email = await fetchEmailBestEffort(user);
  const url = await createCheckout({ userId: user.id, email, offer, returnTo });
  keepCheckoutSite(user.id, returnTo);
  return url;
}

/**
 * Keeps which site the checkout was opened on: the one the account became a Supporter on, once
 * its access is seen (keepSupporterSince). Like trackEvent, a metric never breaks a checkout.
 *
 * Read straight on the database:
 *   SELECT COALESCE(supporter_site, 'unknown') AS site, COUNT(*) AS supporters
 *   FROM users WHERE supporter_since IS NOT NULL GROUP BY site;
 */
function keepCheckoutSite(userId: string, returnTo: BillingReturn): void {
  try {
    markCheckoutOpened(userId, billingSiteOf(returnTo));
  } catch {
    // The measure misses this one; the checkout opens.
  }
}

// ─── Portal ────────────────────────────────────────────────────────────────

/**
 * The portal of the Polar customer holding this account's subscription. An account that absorbed
 * another (account merge) may hold it under the absorbed id, which Polar never lets us change:
 * the customer with supporter access goes first, then any customer Polar knows.
 */
export async function getPortalUrl(userId: string, returnTo: BillingReturn = 'configure'): Promise<string | null> {
  const absorbed = listAbsorbedIds(userId);
  if (absorbed.length === 0) return createPortalUrl(userId, returnTo);

  const ids = [userId, ...absorbed];
  const states = await Promise.all(ids.map((id) => getCustomerState(id)));
  const supporterIndex = states.findIndex((state) => isSupporter(state));
  const ordered = supporterIndex >= 0 ? [ids[supporterIndex]!, ...ids.filter((_, i) => i !== supporterIndex)] : ids;
  for (const id of ordered) {
    const url = await createPortalUrl(id, returnTo);
    if (url) return url;
  }
  return null;
}

// ─── Entitlement ───────────────────────────────────────────────────────────

const ENTITLEMENT_TTL_MS = 10 * 60 * 1000;
// Every stream request asks, and most members are not Supporters: a "no" is kept longer.
// After a purchase, /configure and sign-in read fresh, so the wait is 0 in practice.
const NOT_ENTITLED_TTL_MS = 15 * 60 * 1000;
const MIN_POLAR_CALL_INTERVAL_MS = 5 * 1000;

interface EntitlementEntry {
  entitled: boolean;
  founder: boolean;
  /** False when `entitled` is a degraded fallback (Polar failed), not a genuine answer. */
  trustworthy: boolean;
  /** Last successful Polar answer (0 if never). */
  fetchedAt: number;
  /** Last Polar call, successful or not — throttles polling and outages. */
  attemptedAt: number;
}

export interface EntitlementStatus {
  entitled: boolean;
  /** Whether that access is a Founder's, paid once; a Supporter by subscription only is not one. */
  founder: boolean;
  /**
   * False means `entitled: false` is not a confirmed "no" from Polar, just a
   * fallback after a failed lookup. Check this before a destructive action
   * (e.g. revoking a session); feature gates can ignore it.
   */
  trustworthy: boolean;
}

// ttl: 0 disables lru-cache expiry: freshness is checked by hand so the last
// known value is still available as a fallback when Polar is down.
const entitlementCache = createCache<EntitlementEntry>({ maxSize: 5000, ttl: 0 });

export function clearEntitlementCache(): void {
  entitlementCache.clear();
}

/**
 * What is already held here of the account's Supporter access: Polar is never asked. Undefined
 * when nothing is held (the process just started, or no page asked yet). For a choice that
 * cannot wait.
 */
export function knownSupporterAccess(userId: string): boolean | undefined {
  return entitlementCache.get(userId)?.entitled;
}

/** Drops what is known of one account's access, after its Polar customers changed (account merge). */
export function forgetEntitlement(userId: string): void {
  entitlementCache.delete(userId);
}

/**
 * Supporter access of the account, or of any account merged into it: Polar keeps each one's
 * subscription under its own external id.
 */
async function accessOfAny(userId: string): Promise<{ entitled: boolean; founder: boolean }> {
  const ids = [userId, ...listAbsorbedIds(userId)];
  const states = await Promise.all(ids.map((id) => getCustomerState(id)));
  return { entitled: states.some((state) => isSupporter(state)), founder: states.some((state) => isFounder(state)) };
}

/** Use wherever a negative answer triggers a destructive action; see getEntitlement() for the simple case. */
export async function getEntitlementStatus(
  userId: string,
  options: { fresh?: boolean } = {}
): Promise<EntitlementStatus> {
  if (!isPolarConfigured) return { entitled: false, founder: false, trustworthy: true };

  const now = Date.now();
  const entry = entitlementCache.get(userId);
  if (entry) {
    const recentlyAttempted = now - entry.attemptedAt < MIN_POLAR_CALL_INTERVAL_MS;
    const upToDate = now - entry.fetchedAt < (entry.entitled ? ENTITLEMENT_TTL_MS : NOT_ENTITLED_TTL_MS);
    if (recentlyAttempted || (upToDate && !options.fresh)) {
      return { entitled: entry.entitled, founder: entry.founder, trustworthy: entry.trustworthy };
    }
  }

  // A Board opens the manifest, catalogs and streams at once: they share one Polar call.
  let lookup = lookupsInFlight.get(userId);
  if (!lookup) {
    lookup = lookUpEntitlement(userId, entry, now).finally(() => lookupsInFlight.delete(userId));
    lookupsInFlight.set(userId, lookup);
  }
  return lookup;
}

const lookupsInFlight = new Map<string, Promise<EntitlementStatus>>();

async function lookUpEntitlement(
  userId: string,
  entry: EntitlementEntry | undefined,
  now: number
): Promise<EntitlementStatus> {
  try {
    const { entitled, founder } = await accessOfAny(userId);
    entitlementCache.set(userId, { entitled, founder, trustworthy: true, fetchedAt: now, attemptedAt: now });
    if (entitled) keepSupporterSince(userId);
    return { entitled, founder, trustworthy: true };
  } catch (err) {
    const entitled = entry?.entitled ?? false;
    const founder = entry?.founder ?? false;
    logger.warn(
      { userId, reason: err instanceof Error ? err.message : 'unknown' },
      'Polar customer state lookup failed, using last known entitlement'
    );
    entitlementCache.set(userId, {
      entitled,
      founder,
      trustworthy: false,
      fetchedAt: entry?.fetchedAt ?? 0,
      attemptedAt: now,
    });
    return { entitled, founder, trustworthy: false };
  }
}

/**
 * Keeps when the account was first seen a Supporter, for Unseen's conversion at D+30
 * (getUnseenConversion), and the site it paid on (keepCheckoutSite). Like trackEvent, a metric
 * never breaks supporter access.
 */
function keepSupporterSince(userId: string): void {
  try {
    markSupporterSeen(userId, new Date());
  } catch {
    // The measure misses this one; the answer stands.
  }
}

/** Simple boolean check for callers that just gate a feature (fail-closed is fine there). */
export async function getEntitlement(userId: string, options: { fresh?: boolean } = {}): Promise<boolean> {
  return (await getEntitlementStatus(userId, options)).entitled;
}

// ─── Public offer ──────────────────────────────────────────────────────────

const OFFER_TTL_MS = 5 * 60 * 1000;

export interface Offer {
  /** Only whether seats remain: the count itself is never published. */
  founderAvailable: boolean;
}

let offerCache: { value: Offer; at: number } | null = null;

export function clearOfferCache(): void {
  offerCache = null;
}

async function countSeatsSoldOrNull(): Promise<number | null> {
  try {
    return await countFounderSeatsSold();
  } catch (err) {
    logger.warn({ reason: err instanceof Error ? err.message : 'unknown' }, 'Founder seat count failed, hiding the Founder offer');
    return null;
  }
}

export async function getOffer(): Promise<Offer> {
  if (!isFounderConfigured) return { founderAvailable: false };
  const now = Date.now();
  if (offerCache && now - offerCache.at < OFFER_TTL_MS) return offerCache.value;

  const seatsSold = await countSeatsSoldOrNull();
  const value: Offer = { founderAvailable: seatsSold !== null && seatsSold < FOUNDER_SEATS };
  offerCache = { value, at: now };
  return value;
}
