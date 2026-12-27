import { z } from 'zod';
import { config, requirePolarConfig, type ResolvedPolarConfig } from '../config/index.js';
import { createChildLogger } from './logger.js';

const POLAR_API_BASE = {
  production: 'https://api.polar.sh',
  sandbox: 'https://sandbox-api.polar.sh',
} as const;

const REQUEST_TIMEOUT_MS = 5000;

// Only the fields we actually read: Zod strips everything else.
const checkoutResponseSchema = z.object({ url: z.string().url() });
const customerSessionResponseSchema = z.object({ customer_portal_url: z.string().url() });
const customerStateResponseSchema = z.object({
  active_subscriptions: z.array(z.object({ status: z.string() })),
  // Founder access arrives as a benefit grant (ADR 0003); older or partial payloads may omit it.
  granted_benefits: z.array(z.object({ benefit_id: z.string() })).default([]),
});
const countResponseSchema = z.object({ pagination: z.object({ total_count: z.number().int().nonnegative() }) });

export type CustomerState = z.infer<typeof customerStateResponseSchema>;

export class PolarApiError extends Error {
  readonly status: number;

  constructor(operation: string, status: number) {
    // Status only: Polar response bodies are never copied into errors or logs.
    super(`Polar ${operation} failed with status ${status}`);
    this.name = 'PolarApiError';
    this.status = status;
  }
}

type PolarOperation = 'checkout' | 'customer_session' | 'customer_state' | 'order_count' | 'metrics';
type PolarOutcome = 'ok' | 'not_found' | 'http_4xx' | 'http_5xx' | 'network';

// Successful calls are not logged one by one: a per-minute summary gives the real call rate.
let callCounts: Partial<Record<PolarOperation, Partial<Record<PolarOutcome, number>>>> = {};
let callTotal = 0;

function countCall(operation: PolarOperation, outcome: PolarOutcome): void {
  const byOutcome = (callCounts[operation] ??= {});
  byOutcome[outcome] = (byOutcome[outcome] ?? 0) + 1;
  callTotal += 1;
}

/** Polar calls since the last take, by operation and outcome. Resets the counters. */
export function takePolarCallCounts(): { total: number } & typeof callCounts {
  const taken = { total: callTotal, ...callCounts };
  callCounts = {};
  callTotal = 0;
  return taken;
}

const logger = createChildLogger('polar');
const CALL_SUMMARY_EVERY_MS = 60 * 1000;

setInterval(() => {
  const counts = takePolarCallCounts();
  if (counts.total > 0) logger.info(counts, 'Polar calls');
}, CALL_SUMMARY_EVERY_MS).unref();

async function polarRequest(
  operation: PolarOperation,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  // The billing token unless another one is given (the read-only one of the owner's figures).
  accessToken: string = requirePolarConfig().accessToken,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${POLAR_API_BASE[config.POLAR_SERVER]}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    countCall(operation, 'network');
    throw err;
  }
  countCall(
    operation,
    response.ok ? 'ok' : response.status === 404 ? 'not_found' : response.status >= 500 ? 'http_5xx' : 'http_4xx',
  );
  return response;
}

export type CheckoutOffer = 'supporter' | 'founder';

/**
 * The page Polar sends the member back to: Stremboxd's settings, Unseen's setup, the Accounts
 * tab of either site's settings, or the Traktboxd site: its home, which is where it reads a
 * checkout that succeeded, or the account tab of the member's page, where the portal is opened.
 */
const RETURN_PATHS = {
  configure: '/configure',
  unseen: '/configure',
  account: '/configure?section=accounts',
  'unseen-account': '/configure?section=accounts',
  traktboxd: '/',
  'traktboxd-account': '/configure?section=account',
} as const;
export type PolarReturn = keyof typeof RETURN_PATHS;

/** The site a billing request comes from: where a checkout is opened, where a reason is given. */
export type BillingSite = 'stremboxd' | 'unseen' | 'traktboxd';

/** The site of that page: Unseen's pages and Traktboxd's are on their own addresses, the others on Stremboxd's. */
export function billingSiteOf(returnTo: PolarReturn): BillingSite {
  if (returnTo === 'traktboxd' || returnTo === 'traktboxd-account') return 'traktboxd';
  return returnTo === 'unseen' || returnTo === 'unseen-account' ? 'unseen' : 'stremboxd';
}

function siteOf(polar: ResolvedPolarConfig, returnTo: PolarReturn): URL {
  const site = billingSiteOf(returnTo);
  if (site === 'traktboxd') return new URL(polar.traktboxdSiteUrl);
  return new URL(site === 'unseen' ? polar.unseenSiteUrl : polar.frontendUrl);
}

/** The address of that page, with `extra` added to its own query. */
function returnUrl(polar: ResolvedPolarConfig, returnTo: PolarReturn, extra: Record<string, string> = {}): string {
  const url = new URL(RETURN_PATHS[returnTo], siteOf(polar, returnTo));
  for (const [name, value] of Object.entries(extra)) url.searchParams.set(name, value);
  return url.toString();
}

export async function createCheckout(params: { userId: string; email?: string; offer?: CheckoutOffer; returnTo?: PolarReturn }): Promise<string> {
  const polar = requirePolarConfig();
  const returnTo = params.returnTo ?? 'configure';
  const site = siteOf(polar, returnTo);
  const products = params.offer === 'founder' ? [polar.productIdFounder!] : [polar.productIdYearly, polar.productIdBimonthly];

  const response = await polarRequest('checkout', 'POST', '/v1/checkouts/', {
    products,
    external_customer_id: params.userId,
    ...(params.email ? { customer_email: params.email } : {}),
    success_url: returnUrl(polar, returnTo, { checkout: 'success' }),
    // The page that embeds the checkout: Polar only talks to that origin.
    embed_origin: site.origin,
    // Copied by Polar to the order and the subscription: which site each one was paid on.
    metadata: { site: billingSiteOf(returnTo) },
  });

  if (!response.ok) {
    throw new PolarApiError('checkout creation', response.status);
  }
  return checkoutResponseSchema.parse(await response.json()).url;
}

export async function createPortalUrl(userId: string, returnTo: PolarReturn = 'configure'): Promise<string | null> {
  const polar = requirePolarConfig();

  const response = await polarRequest('customer_session', 'POST', '/v1/customer-sessions/', {
    external_customer_id: userId,
    return_url: returnUrl(polar, returnTo),
  });

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new PolarApiError('customer session creation', response.status);
  }
  return customerSessionResponseSchema.parse(await response.json()).customer_portal_url;
}

export async function getCustomerState(userId: string): Promise<CustomerState | null> {
  const response = await polarRequest('customer_state', 'GET', `/v1/customers/external/${encodeURIComponent(userId)}/state`);

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new PolarApiError('customer state lookup', response.status);
  }
  return customerStateResponseSchema.parse(await response.json());
}

async function polarCount(operation: string, path: string, params: [string, string][]): Promise<number> {
  const query = new URLSearchParams([...params, ['limit', '1']]);
  const response = await polarRequest('order_count', 'GET', `${path}?${query.toString()}`);
  if (!response.ok) {
    throw new PolarApiError(operation, response.status);
  }
  return countResponseSchema.parse(await response.json()).pagination.total_count;
}

/** Paid seats; a fully refunded order frees its seat. Callers must check isFounderConfigured first. */
export function countFounderSeatsSold(): Promise<number> {
  const { productIdFounder } = requirePolarConfig();
  return polarCount('founder order count', '/v1/orders/', [
    ['product_id', productIdFounder!],
    ['status', 'paid'],
    ['status', 'partially_refunded'],
  ]);
}

const amount = z.number().nullable().transform((value) => value ?? 0);
const count = z.number().nullish().transform((value) => value ?? 0);
const metricsResponseSchema = z.object({
  periods: z.array(
    z.object({
      timestamp: z.string(),
      net_revenue: amount,
      net_cumulative_revenue: amount,
      one_time_products_net_revenue: amount,
      new_subscriptions_net_revenue: amount,
      renewed_subscriptions_net_revenue: amount,
      // Subscriptions running at the end of the month, the free ones included; those not set to
      // end with their period; one-time purchases made in the month.
      active_subscriptions: count,
      committed_subscriptions: count,
      one_time_products: count,
    }),
  ),
});

/** One month of Polar's own accounts, in cents of the organization's currency. */
export type NetRevenueMonth = z.infer<typeof metricsResponseSchema>['periods'][number];

const NET_REVENUE_METRICS = [
  'net_revenue',
  'net_cumulative_revenue',
  'one_time_products_net_revenue',
  'new_subscriptions_net_revenue',
  'renewed_subscriptions_net_revenue',
  'active_subscriptions',
  'committed_subscriptions',
  'one_time_products',
] as const;

/**
 * Net revenue (after Polar's fees and sales tax, the "Net" of Polar's Finance page) month by
 * month, oldest first, the months being those of `timezone`. The cumulative figure counts every
 * sale since the first one, whatever the range asked.
 */
export async function getNetRevenueByMonth(params: {
  accessToken: string;
  startDate: string;
  endDate: string;
  timezone: string;
}): Promise<NetRevenueMonth[]> {
  const query = new URLSearchParams([
    ['start_date', params.startDate],
    ['end_date', params.endDate],
    ['interval', 'month'],
    ['timezone', params.timezone],
    ...NET_REVENUE_METRICS.map((metric): [string, string] => ['metrics', metric]),
  ]);
  const response = await polarRequest('metrics', 'GET', `/v1/metrics/?${query.toString()}`, undefined, params.accessToken);
  if (!response.ok) {
    throw new PolarApiError('metrics lookup', response.status);
  }
  return metricsResponseSchema.parse(await response.json()).periods;
}
