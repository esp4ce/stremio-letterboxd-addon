import { config } from '../../config/index.js';
import { getDb } from '../../db/index.js';
import { createChildLogger } from '../../lib/logger.js';
import { activityDayOf } from '../../lib/member-activity.js';
import { getTotalUniqueUsers } from '../../lib/metrics.js';
import { getNetRevenueByMonth, PolarApiError } from '../../lib/polar.js';

const logger = createChildLogger('owner-stats');

/** Days and months are the owner's: a member who joins at 00:30 in Paris joined today. */
export const OWNER_TIME_ZONE = 'Europe/Paris';

const DAY_MS = 24 * 60 * 60 * 1000;
const SERIES_DAYS = 7;
const ACTIVE_DAYS = 7;
const USE_DAYS = 30;
/**
 * Polar answers monthly figures over 1460 days at most. The cumulative figure is not bound by the
 * range; the Supporter and Founder shares are, and count the sales of this many days.
 */
const REVENUE_RANGE_DAYS = 1400;
/** Polar's accounts are kept in the organization's payout currency. */
const REVENUE_CURRENCY = 'usd';
const REVENUE_TTL_MS = 15 * 60 * 1000;

const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: OWNER_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The calendar day of an instant in the owner's time zone, as YYYY-MM-DD. */
export function ownerDayOf(instant: Date): string {
  return dayFormat.format(instant);
}

const clockFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: OWNER_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** What the owner's clock shows at an instant, read as if it were UTC. */
function ownerClockAsUtc(instant: Date): number {
  const parts = Object.fromEntries(clockFormat.formatToParts(instant).map((part) => [part.type, Number(part.value)]));
  return Date.UTC(parts['year']!, parts['month']! - 1, parts['day']!, parts['hour']!, parts['minute']!, parts['second']!);
}

/** The instant a calendar day starts in the owner's time zone. Midnight is never in a clock change there. */
export function startOfOwnerDay(day: string): Date {
  const midnightAsUtc = Date.parse(`${day}T00:00:00Z`);
  const guess = new Date(midnightAsUtc - (ownerClockAsUtc(new Date(midnightAsUtc)) - midnightAsUtc));
  return new Date(guess.getTime() - (ownerClockAsUtc(guess) - midnightAsUtc));
}

/** The calendar day `days` before or after another. */
function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export type SectionStatus = 'ok' | 'stale' | 'unavailable';

export interface OwnerUserStats {
  status: 'ok';
  new_today: number;
  /** Seven days, oldest first; the last one is today, still running. */
  new_7d: Array<{ day: string; count: number }>;
  new_7d_total: number;
  new_month: number;
  active_7d: number;
  total: number;
  total_by_tier: { public: number; linked: number };
  /**
   * The same counts by tier: t1 only gave a username on the configure page, t2 signed in. The
   * tier is the one the account has now: one that gave a username and signed in later is t2.
   */
  by_tier: {
    new_today: TierCount;
    new_7d: Array<{ day: string } & TierCount>;
    new_7d_total: TierCount;
    new_month: TierCount;
    total: TierCount;
    /**
     * Accounts that installed the addon: their own address was loaded in Stremio, or they used
     * the addon a first time. Counted on the day of that install, whenever the account was created.
     */
    installed_today: TierCount;
    installed_7d: Array<{ day: string } & TierCount>;
    installed_7d_total: TierCount;
    installed_month: TierCount;
    installed: TierCount;
    /** Accounts that used the addon (a catalog, a stream or an action) in the last 30 days. */
    used_30d: TierCount;
  };
}

export interface TierCount {
  t1: number;
  t2: number;
}

const noOne = (): TierCount => ({ t1: 0, t2: 0 });
const sumOf = ({ t1, t2 }: TierCount): number => t1 + t2;

interface DayCounts {
  today: TierCount;
  series: Array<{ day: string } & TierCount>;
  week: TierCount;
  month: TierCount;
}

/** Counts accounts by the owner's day an instant of theirs falls on: today, seven days, this month. */
function countByOwnerDay(column: 'created_at' | 'installed_at', now: Date): DayCounts {
  const today = ownerDayOf(now);
  const firstSeriesDay = shiftDay(today, -(SERIES_DAYS - 1));
  const firstMonthDay = `${today.slice(0, 7)}-01`;
  const earliest = firstSeriesDay < firstMonthDay ? firstSeriesDay : firstMonthDay;

  // datetime() reads both spellings the column holds (SQLite's own and ISO 8601).
  const rows = getDb()
    .prepare(`SELECT ${column} AS at, tier FROM users WHERE datetime(${column}) >= datetime(?)`)
    .all(startOfOwnerDay(earliest).toISOString()) as Array<{ at: string; tier: number }>;

  const perDay = new Map<string, TierCount>();
  for (const { at, tier } of rows) {
    // SQLite's own spelling carries no zone: it is UTC.
    const instant = new Date(/[zZ]|[+-]\d\d:\d\d$/.test(at) ? at : `${at.replace(' ', 'T')}Z`);
    const day = ownerDayOf(instant);
    const count = perDay.get(day) ?? noOne();
    count[tier === 1 ? 't1' : 't2'] += 1;
    perDay.set(day, count);
  }

  const series = Array.from({ length: SERIES_DAYS }, (_, index) => {
    const day = shiftDay(firstSeriesDay, index);
    return { day, ...(perDay.get(day) ?? noOne()) };
  });
  const week = noOne();
  for (const { t1, t2 } of series) {
    week.t1 += t1;
    week.t2 += t2;
  }
  const month = noOne();
  for (const [day, count] of perDay) {
    if (day >= firstMonthDay && day <= today) {
      month.t1 += count.t1;
      month.t2 += count.t2;
    }
  }
  return { today: perDay.get(today) ?? noOne(), series, week, month };
}

/** Counts accounts by the tier they have now. */
function countByTier(where: string, ...params: unknown[]): TierCount {
  const rows = getDb().prepare(`SELECT tier, COUNT(*) AS count FROM users WHERE ${where} GROUP BY tier`).all(...params) as Array<{
    tier: number;
    count: number;
  }>;
  const counts = noOne();
  for (const { tier, count } of rows) counts[tier === 1 ? 't1' : 't2'] += count;
  return counts;
}

export function getOwnerUserStats(now: Date): OwnerUserStats {
  const db = getDb();
  const joined = countByOwnerDay('created_at', now);
  const installed = countByOwnerDay('installed_at', now);

  // The dashboard's own definition of an active member: one with an event in the window.
  const { count: active } = db
    .prepare('SELECT COUNT(DISTINCT user_id) AS count FROM events WHERE user_id IS NOT NULL AND created_at >= ?')
    .get(new Date(now.getTime() - ACTIVE_DAYS * DAY_MS).toISOString().slice(0, 19).replace('T', ' ')) as { count: number };

  const totals = getTotalUniqueUsers();
  return {
    status: 'ok',
    new_today: sumOf(joined.today),
    new_7d: joined.series.map((entry) => ({ day: entry.day, count: sumOf(entry) })),
    new_7d_total: sumOf(joined.week),
    new_month: sumOf(joined.month),
    active_7d: active,
    total: totals.total,
    total_by_tier: { public: totals.tier1, linked: totals.tier2 },
    by_tier: {
      new_today: joined.today,
      new_7d: joined.series,
      new_7d_total: joined.week,
      new_month: joined.month,
      total: { t1: totals.tier1, t2: totals.tier2 },
      installed_today: installed.today,
      installed_7d: installed.series,
      installed_7d_total: installed.week,
      installed_month: installed.month,
      installed: countByTier('installed_at IS NOT NULL'),
      used_30d: countByTier('last_seen_on > ?', activityDayOf(new Date(now.getTime() - USE_DAYS * DAY_MS))),
    },
  };
}

export interface OwnerRevenueFigures {
  month: { period: string; net_cents: number };
  lifetime: { net_cents: number; supporter_net_cents: number; founder_net_cents: number };
}

export type OwnerRevenueStats =
  | ({ status: 'ok' | 'stale'; as_of: string; currency: string } & OwnerRevenueFigures)
  | { status: 'unavailable'; as_of: null; currency: string };

export interface OwnerSupporterCounts {
  /** Subscriptions running now, the free ones included. */
  supporters: number;
  /** Those of them not set to end with their period. */
  supporters_renewing: number;
  /** One-time purchases, over the same days as the revenue shares: the Founder seats sold. */
  founders: number;
}

export type OwnerSupporterStats =
  | ({ status: 'ok' | 'stale'; as_of: string } & OwnerSupporterCounts)
  | { status: 'unavailable'; as_of: null };

let lastRevenue: { figures: OwnerRevenueFigures; counts: OwnerSupporterCounts; readAt: number } | null = null;
let lastRevenueAttemptAt = 0;

/** Forget the revenue read from Polar (tests). */
export function clearOwnerRevenueCache(): void {
  lastRevenue = null;
  lastRevenueAttemptAt = 0;
}

async function readRevenue(
  accessToken: string,
  now: Date,
): Promise<{ figures: OwnerRevenueFigures; counts: OwnerSupporterCounts }> {
  const today = ownerDayOf(now);
  const months = await getNetRevenueByMonth({
    accessToken,
    startDate: shiftDay(today, -REVENUE_RANGE_DAYS),
    endDate: today,
    timezone: OWNER_TIME_ZONE,
  });

  const period = today.slice(0, 7);
  const last = months.at(-1);
  const current = last && ownerDayOf(new Date(last.timestamp)).slice(0, 7) === period ? last : undefined;
  return {
    figures: {
      month: { period, net_cents: current?.net_revenue ?? 0 },
      lifetime: {
        net_cents: last?.net_cumulative_revenue ?? 0,
        supporter_net_cents: months.reduce(
          (sum, month) => sum + month.new_subscriptions_net_revenue + month.renewed_subscriptions_net_revenue,
          0,
        ),
        founder_net_cents: months.reduce((sum, month) => sum + month.one_time_products_net_revenue, 0),
      },
    },
    counts: {
      supporters: last?.active_subscriptions ?? 0,
      supporters_renewing: last?.committed_subscriptions ?? 0,
      founders: months.reduce((sum, month) => sum + month.one_time_products, 0),
    },
  };
}

/**
 * Read from Polar at most once per REVENUE_TTL_MS, failures included. When Polar fails, the last
 * figures read are served as stale: the member counts never wait on Polar.
 */
export async function getOwnerRevenueStats(now: Date): Promise<OwnerRevenueStats> {
  const accessToken = config.POLAR_STATS_TOKEN;
  if (!accessToken) return { status: 'unavailable', as_of: null, currency: REVENUE_CURRENCY };

  if (now.getTime() - lastRevenueAttemptAt >= REVENUE_TTL_MS) {
    lastRevenueAttemptAt = now.getTime();
    try {
      lastRevenue = { ...(await readRevenue(accessToken, now)), readAt: now.getTime() };
    } catch (err) {
      // Status only: nothing of Polar's answer is logged.
      logger.warn({ status: err instanceof PolarApiError ? err.status : undefined }, 'Revenue read failed');
    }
  }

  if (!lastRevenue) return { status: 'unavailable', as_of: null, currency: REVENUE_CURRENCY };
  return {
    status: now.getTime() - lastRevenue.readAt < REVENUE_TTL_MS ? 'ok' : 'stale',
    as_of: new Date(lastRevenue.readAt).toISOString(),
    currency: REVENUE_CURRENCY,
    ...lastRevenue.figures,
  };
}

/** The Supporter and Founder counts of the read that getOwnerRevenueStats last made. */
export function getOwnerSupporterStats(now: Date): OwnerSupporterStats {
  if (!lastRevenue) return { status: 'unavailable', as_of: null };
  return {
    status: now.getTime() - lastRevenue.readAt < REVENUE_TTL_MS ? 'ok' : 'stale',
    as_of: new Date(lastRevenue.readAt).toISOString(),
    ...lastRevenue.counts,
  };
}

export interface OwnerStats {
  v: 1;
  generated_at: string;
  tz: string;
  users: OwnerUserStats;
  revenue: OwnerRevenueStats;
  supporters: OwnerSupporterStats;
}

export async function getOwnerStats(now: Date = new Date()): Promise<OwnerStats> {
  const revenue = await getOwnerRevenueStats(now);
  return {
    v: 1,
    generated_at: now.toISOString(),
    tz: OWNER_TIME_ZONE,
    users: getOwnerUserStats(now),
    revenue,
    supporters: getOwnerSupporterStats(now),
  };
}
