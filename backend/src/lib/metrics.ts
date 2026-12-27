import { createHmac } from 'node:crypto';
import type Database from 'better-sqlite3';
import { jwtConfig } from '../config/index.js';
import { getDb } from '../db/index.js';
import { recordAddonUse } from './member-activity.js';
import { capture } from './posthog.js';

function sinceDate(days: number): string {
  if (days === 0) return '1970-01-01T00:00:00.000Z';
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

function countQuery(db: Database.Database, sql: string, ...params: unknown[]): number {
  return (db.prepare(sql).get(...params) as { count: number }).count;
}

/** Fill missing hours/days with 0 so charts have continuous data */
function fillTimeGaps(
  data: Array<{ date: string; count: number }>,
  sinceISO: string,
  granularity: 'hour' | 'day',
): Array<{ date: string; count: number }> {
  if (data.length === 0) return data;

  const existing = new Map(data.map((d) => [d.date, d.count]));
  const result: Array<{ date: string; count: number }> = [];
  const now = new Date();
  const start = new Date(sinceISO);

  if (granularity === 'hour') {
    // Round start down to the hour
    start.setMinutes(0, 0, 0);
    const cursor = new Date(start);
    while (cursor <= now) {
      const key = cursor.toISOString().slice(0, 13) + ':00'; // YYYY-MM-DDTHH:00
      result.push({ date: key, count: existing.get(key) ?? 0 });
      cursor.setHours(cursor.getHours() + 1);
    }
  } else {
    // Round start to date
    const cursor = new Date(start.toISOString().slice(0, 10));
    const todayStr = now.toISOString().slice(0, 10);
    while (cursor.toISOString().slice(0, 10) <= todayStr) {
      const key = cursor.toISOString().slice(0, 10); // YYYY-MM-DD
      result.push({ date: key, count: existing.get(key) ?? 0 });
      cursor.setDate(cursor.getDate() + 1);
    }
  }

  return result;
}

export type EventType =
  | 'install'
  | 'catalog_watchlist'
  | 'catalog_diary'
  | 'catalog_friends'
  | 'catalog_list'
  | 'catalog_liked'
  | 'catalog_watched'
  | 'catalog_popular'
  | 'catalog_top250'
  | 'catalog_recommended'
  | 'catalog_search'
  | 'stream'
  | 'action_watched'
  | 'action_liked'
  | 'action_watchlist'
  | 'action_rate'
  | 'action_diary'
  | 'diary_locked_click'
  | 'diary_duplicate_shown'
  | 'diary_log_again'
  | 'diary_entry_updated'
  | 'native_sync_logged'
  | 'native_sync_flagged'
  | 'native_sync_failed'
  | 'login'
  | 'manifest_view'
  | 'validate_username'
  | 'supporter_reason';

/**
 * What using the addon is: asking for a catalog or a stream, or acting on a film. Reading a
 * manifest, signing in on the site or typing a username is not, and neither is what a worker does.
 */
export const ADDON_USE_EVENTS: ReadonlySet<EventType> = new Set<EventType>([
  'catalog_watchlist',
  'catalog_diary',
  'catalog_friends',
  'catalog_list',
  'catalog_liked',
  'catalog_watched',
  'catalog_popular',
  'catalog_top250',
  'catalog_recommended',
  'catalog_search',
  'stream',
  'action_watched',
  'action_liked',
  'action_watchlist',
  'action_rate',
  'action_diary',
  'diary_locked_click',
  'diary_duplicate_shown',
  'diary_log_again',
  'diary_entry_updated',
]);

/**
 * How a member is named to the analytics service. The member id is also the member's first install
 * address (lib/install-url.ts): whoever holds it reads that member's catalogs, so it stays here.
 * A keyed digest names the same member the same way every time, and leads back to no address.
 */
function analyticsIdOf(userId: string): string {
  return createHmac('sha256', jwtConfig.secret).update(`analytics:${userId}`).digest('hex').slice(0, 32);
}

export function trackEvent(event: EventType, userId?: string, metadata?: Record<string, unknown>, anonymousId?: string): void {
  try {
    if (userId && ADDON_USE_EVENTS.has(event)) recordAddonUse(userId);
  } catch {
    // Like the event itself: never breaks the request
  }
  try {
    const db = getDb();
    db.prepare(
      'INSERT INTO events (event, user_id, metadata, anonymous_id) VALUES (?, ?, ?, ?)'
    ).run(event, userId ?? null, metadata ? JSON.stringify(metadata) : null, anonymousId ?? null);
    capture(event, userId ? analyticsIdOf(userId) : anonymousId, metadata);
  } catch {
    // Silently fail — metrics should never break the app
  }
}

export interface MetricsSummary {
  total_events: number;
  total_users: number;
  events_by_type: Record<string, number>;
  time_events: Array<{ date: string; count: number }>;
  granularity: 'hour' | 'day';
  daily_active_users: Array<{ date: string; count: number }>;
  top_catalogs: Array<{ catalog: string; count: number }>;
  growth?: {
    avgEventsPerDay: number;
    newUsersInPeriod: number;
    projectedDbSizeIn30Days: string;
  };
  database?: {
    totalEvents: number;
    oldestEvent: string | null;
    sizeBytes: number;
    sizeMB: string;
  };
}

export function getMetricsSummary(days: number = 30, includeEnriched: boolean = false): MetricsSummary {
  const db = getDb();
  const since = sinceDate(days);

  const totalEventsCount = countQuery(db, 'SELECT COUNT(*) as count FROM events WHERE created_at >= ?', since);
  const totalUsersCount = countQuery(db, 'SELECT COUNT(DISTINCT user_id) as count FROM events WHERE user_id IS NOT NULL AND created_at >= ?', since);

  const eventsByType = db.prepare(
    'SELECT event, COUNT(*) as count FROM events WHERE created_at >= ? GROUP BY event ORDER BY count DESC'
  ).all(since) as Array<{ event: string; count: number }>;

  // Hourly granularity for short periods, daily otherwise
  const useHourly = days > 0 && days <= 1;
  const granularity: 'hour' | 'day' = useHourly ? 'hour' : 'day';

  const rawTimeEvents = useHourly
    ? db.prepare(
        `SELECT strftime('%Y-%m-%dT%H:00', created_at) as date, COUNT(*) as count
         FROM events WHERE created_at >= ?
         GROUP BY strftime('%Y-%m-%dT%H:00', created_at) ORDER BY date ASC`
      ).all(since) as Array<{ date: string; count: number }>
    : db.prepare(
        `SELECT date(created_at) as date, COUNT(*) as count
         FROM events WHERE created_at >= ?
         GROUP BY date(created_at) ORDER BY date ASC`
      ).all(since) as Array<{ date: string; count: number }>;

  // Fill gaps so charts show 0 for missing periods
  const timeEvents = fillTimeGaps(rawTimeEvents, since, granularity);

  const dailyActiveUsers = db.prepare(
    `SELECT date(created_at) as date, COUNT(DISTINCT user_id) as count
     FROM events WHERE user_id IS NOT NULL AND created_at >= ?
     GROUP BY date(created_at) ORDER BY date DESC`
  ).all(since) as Array<{ date: string; count: number }>;

  const topCatalogs = db.prepare(
    `SELECT event as catalog, COUNT(*) as count
     FROM events WHERE event LIKE 'catalog_%' AND created_at >= ?
     GROUP BY event ORDER BY count DESC`
  ).all(since) as Array<{ catalog: string; count: number }>;

  const byTypeMap: Record<string, number> = {};
  for (const row of eventsByType) {
    byTypeMap[row.event] = row.count;
  }

  const summary: MetricsSummary = {
    total_events: totalEventsCount,
    total_users: totalUsersCount,
    events_by_type: byTypeMap,
    time_events: timeEvents,
    granularity,
    daily_active_users: dailyActiveUsers,
    top_catalogs: topCatalogs,
  };

  if (includeEnriched) {
    const avgEventsPerDay = timeEvents.length > 0
      ? timeEvents.reduce((sum, d) => sum + d.count, 0) / (useHourly ? 1 : timeEvents.length)
      : 0;

    const newUsersInPeriod = countQuery(db, 'SELECT COUNT(*) as count FROM users WHERE created_at >= ?', since);

    const pageCount = db.pragma('page_count', { simple: true }) as number;
    const pageSize = db.pragma('page_size', { simple: true }) as number;
    const sizeBytes = pageCount * pageSize;

    const totalEventsAll = countQuery(db, 'SELECT COUNT(*) as count FROM events');
    const oldestEvent = (
      db.prepare('SELECT created_at FROM events ORDER BY created_at ASC LIMIT 1').get() as { created_at: string } | undefined
    )?.created_at ?? null;

    summary.growth = {
      avgEventsPerDay: parseFloat(avgEventsPerDay.toFixed(2)),
      newUsersInPeriod,
      projectedDbSizeIn30Days: ((sizeBytes + avgEventsPerDay * 30 * 500) / 1024 / 1024).toFixed(2),
    };

    summary.database = {
      totalEvents: totalEventsAll,
      oldestEvent,
      sizeBytes,
      sizeMB: (sizeBytes / 1024 / 1024).toFixed(2),
    };
  }

  return summary;
}

export interface UserMetrics {
  userId: string;
  username: string | null;
  displayName: string | null;
  tier: number;
  totalEvents: number;
  lastActivity: string;
  firstSeen: string;
  breakdown: {
    catalog_views: number;
    streams: number;
    actions: number;
    logins: number;
  };
}

export interface TopUsersMetrics {
  overview: {
    totalUsers: number;
    activeUsers: number;
    totalEvents: number;
    avgEventsPerUser: number;
    newUsers: number;
  };
  topUsers: UserMetrics[];
}

export function getTopUsers(days: number = 30, limit: number = 50): TopUsersMetrics {
  const db = getDb();
  const since = sinceDate(days);

  const totalUsers = countQuery(db, 'SELECT COUNT(*) as count FROM users');
  const activeUsers = countQuery(db, 'SELECT COUNT(DISTINCT user_id) as count FROM events WHERE user_id IS NOT NULL AND created_at >= ?', since);
  const totalEvents = countQuery(db, 'SELECT COUNT(*) as count FROM events WHERE created_at >= ?', since);
  const avgEventsPerUser = totalUsers > 0 ? totalEvents / totalUsers : 0;
  const newUsers = countQuery(db, 'SELECT COUNT(*) as count FROM users WHERE created_at >= ?', since);

  // Top users
  const topUsersRaw = db.prepare(`
    SELECT
      e.user_id,
      u.letterboxd_username,
      u.letterboxd_display_name,
      u.tier,
      COUNT(*) as total_events,
      MAX(e.created_at) as last_activity,
      MIN(e.created_at) as first_seen
    FROM events e
    LEFT JOIN users u ON e.user_id = u.id
    WHERE e.created_at >= ? AND e.user_id IS NOT NULL
    GROUP BY e.user_id
    ORDER BY total_events DESC
    LIMIT ?
  `).all(since, limit) as Array<{
    user_id: string;
    letterboxd_username: string | null;
    letterboxd_display_name: string | null;
    tier: number;
    total_events: number;
    last_activity: string;
    first_seen: string;
  }>;

  // Breakdown for all top users in a single aggregated query (avoids N+1).
  const userIds = topUsersRaw.map((u) => u.user_id);
  const breakdownMap = new Map<string, { catalog_views: number; streams: number; actions: number; logins: number }>();
  if (userIds.length > 0) {
    const placeholders = userIds.map(() => '?').join(',');
    const breakdownRows = db.prepare(`
      SELECT
        user_id,
        SUM(CASE WHEN event LIKE 'catalog_%' THEN 1 ELSE 0 END) as catalog_views,
        SUM(CASE WHEN event = 'stream' THEN 1 ELSE 0 END) as streams,
        SUM(CASE WHEN event LIKE 'action_%' THEN 1 ELSE 0 END) as actions,
        SUM(CASE WHEN event = 'login' THEN 1 ELSE 0 END) as logins
      FROM events
      WHERE user_id IN (${placeholders}) AND created_at >= ?
      GROUP BY user_id
    `).all(...userIds, since) as Array<{
      user_id: string;
      catalog_views: number;
      streams: number;
      actions: number;
      logins: number;
    }>;
    for (const row of breakdownRows) {
      breakdownMap.set(row.user_id, {
        catalog_views: row.catalog_views,
        streams: row.streams,
        actions: row.actions,
        logins: row.logins,
      });
    }
  }

  const topUsers: UserMetrics[] = topUsersRaw.map((user) => ({
    userId: user.user_id,
    username: user.letterboxd_username,
    displayName: user.letterboxd_display_name,
    tier: user.tier ?? 1,
    totalEvents: user.total_events,
    lastActivity: user.last_activity,
    firstSeen: user.first_seen,
    breakdown: breakdownMap.get(user.user_id) ?? { catalog_views: 0, streams: 0, actions: 0, logins: 0 },
  }));

  return {
    overview: {
      totalUsers,
      activeUsers,
      totalEvents,
      avgEventsPerUser: parseFloat(avgEventsPerUser.toFixed(2)),
      newUsers,
    },
    topUsers,
  };
}

export interface UniqueUsersCount {
  tier1: number;
  tier2: number;
  total: number;
}

/**
 * Registered users per tier, read from the users table: it is permanent, unlike
 * events, so the totals survive the event purge.
 */
export function getTotalUniqueUsers(): UniqueUsersCount {
  const rows = getDb()
    .prepare('SELECT tier, COUNT(*) AS count FROM users GROUP BY tier')
    .all() as Array<{ tier: number; count: number }>;

  const countFor = (tier: number) => rows.find((row) => row.tier === tier)?.count ?? 0;
  const tier1 = countFor(1);
  const tier2 = countFor(2);
  return { tier1, tier2, total: tier1 + tier2 };
}

export interface PeakHourEntry {
  hour: number;
  count: number;
}

export function getPeakHours(days: number = 30): PeakHourEntry[] {
  const db = getDb();
  const since = sinceDate(days);

  const rows = db.prepare(
    `SELECT CAST(strftime('%H', created_at) AS INTEGER) as hour, COUNT(*) as count
     FROM events WHERE created_at >= ?
     GROUP BY strftime('%H', created_at)
     ORDER BY hour`
  ).all(since) as PeakHourEntry[];

  // Fill missing hours with 0
  const hourMap = new Map(rows.map((r) => [r.hour, r.count]));
  return Array.from({ length: 24 }, (_, i) => ({ hour: i, count: hourMap.get(i) ?? 0 }));
}

// ═══════════════════════════════════════════════════════════════════════════
// Product metrics — real addon usage data
// ═══════════════════════════════════════════════════════════════════════════

export interface TopFilm {
  imdbId: string;
  title?: string;
  count: number;
}

export function getTopStreamedFilms(days: number = 30, limit: number = 20): TopFilm[] {
  const db = getDb();
  const since = sinceDate(days);

  return db.prepare(
    `SELECT json_extract(metadata, '$.imdbId') as imdbId, COUNT(*) as count
     FROM events
     WHERE event = 'stream' AND metadata IS NOT NULL AND created_at >= ?
     GROUP BY json_extract(metadata, '$.imdbId')
     HAVING imdbId IS NOT NULL
     ORDER BY count DESC
     LIMIT ?`
  ).all(since, limit) as TopFilm[];
}

export interface TopList {
  listId: string;
  listName?: string;
  count: number;
}

export function getTopAccessedLists(days: number = 30, limit: number = 20): TopList[] {
  const db = getDb();
  const since = sinceDate(days);

  return db.prepare(
    `SELECT
       json_extract(metadata, '$.listId') as listId,
       (SELECT json_extract(e2.metadata, '$.listName')
        FROM events e2
        WHERE e2.event = 'catalog_list'
          AND json_extract(e2.metadata, '$.listId') = json_extract(e.metadata, '$.listId')
          AND json_extract(e2.metadata, '$.listName') IS NOT NULL
        ORDER BY e2.created_at DESC LIMIT 1) as listName,
       COUNT(*) as count
     FROM events e
     WHERE event = 'catalog_list' AND metadata IS NOT NULL AND created_at >= ?
     GROUP BY json_extract(metadata, '$.listId')
     HAVING listId IS NOT NULL
     ORDER BY count DESC
     LIMIT ?`
  ).all(since, limit) as TopList[];
}

export interface ActionBreakdown {
  action: string;
  count: number;
}

export function getActionBreakdown(days: number = 30): ActionBreakdown[] {
  const db = getDb();
  const since = sinceDate(days);

  return db.prepare(
    `SELECT event as action, COUNT(*) as count
     FROM events
     WHERE event LIKE 'action_%' AND created_at >= ?
     GROUP BY event
     ORDER BY count DESC`
  ).all(since) as ActionBreakdown[];
}

export interface TopActionedFilm {
  filmId: string;
  imdbId?: string;
  title?: string;
  action: string;
  count: number;
}

export function getTopActionedFilms(days: number = 30, limit: number = 20): TopActionedFilm[] {
  const db = getDb();
  const since = sinceDate(days);

  return db.prepare(
    `SELECT
       json_extract(metadata, '$.filmId') as filmId,
       (SELECT json_extract(e2.metadata, '$.imdbId')
        FROM events e2
        WHERE e2.event LIKE 'action_%'
          AND json_extract(e2.metadata, '$.filmId') = json_extract(e.metadata, '$.filmId')
          AND json_extract(e2.metadata, '$.imdbId') IS NOT NULL
        ORDER BY e2.created_at DESC LIMIT 1) as imdbId,
       event as action,
       COUNT(*) as count
     FROM events e
     WHERE event LIKE 'action_%' AND metadata IS NOT NULL AND created_at >= ?
     GROUP BY json_extract(metadata, '$.filmId'), event
     HAVING filmId IS NOT NULL
     ORDER BY count DESC
     LIMIT ?`
  ).all(since, limit) as TopActionedFilm[];
}

export interface CatalogBreakdownEntry {
  catalog: string;
  tier: string;
  count: number;
}

export function getCatalogBreakdown(days: number = 30): CatalogBreakdownEntry[] {
  const db = getDb();
  const since = sinceDate(days);

  return db.prepare(
    `SELECT event as catalog,
            CASE WHEN user_id IS NOT NULL THEN 'auth' ELSE 'public' END as tier,
            COUNT(*) as count
     FROM events
     WHERE event LIKE 'catalog_%' AND created_at >= ?
     GROUP BY event, tier
     ORDER BY count DESC`
  ).all(since) as CatalogBreakdownEntry[];
}

// ─── Unseen conversion ─────────────────────────────────────────────────────

/** A Stremboxd Account counts as converted when seen a Supporter within this many days of its creation. */
export const CONVERSION_WINDOW_DAYS = 30;

export interface ConversionCohort {
  accounts: number;
  converted: number;
  /** converted / accounts, rounded to 3 decimals; null without any account. */
  rate: number | null;
}

export interface UnseenConversion extends ConversionCohort {
  windowDays: number;
  /** Accounts created on Unseen less than 30 days ago: not measurable yet, left out of the rate. */
  pending: number;
  /** The same, per month the accounts were created (UTC, YYYY-MM). */
  byMonth: Array<ConversionCohort & { month: string }>;
}

const rateOf = (converted: number, accounts: number) => (accounts === 0 ? null : Math.round((converted / accounts) * 1000) / 1000);

/**
 * Free → Supporter conversion at D+30 of the Stremboxd Accounts created on Unseen
 * (users.created_via = 'unseen'): of those created at least 30 days ago, the share first seen a
 * Supporter (users.supporter_since) within 30 days of their creation. Counts only, no account.
 *
 * The same, straight on the database (now = the time of the measure):
 *   SELECT COUNT(*) AS accounts,
 *          SUM(supporter_since IS NOT NULL AND julianday(supporter_since) - julianday(created_at) <= 30) AS converted
 *   FROM users
 *   WHERE created_via = 'unseen' AND julianday(created_at) <= julianday('now') - 30;
 *
 * supporter_since is when Stremboxd first saw the access, not when Polar took the payment: an
 * Unseen member's access is read each time their catalogs are served, so the two are minutes
 * apart for an active member. An account merged into a Letterboxd account is gone from both counts.
 */
export function getUnseenConversion(now: Date = new Date()): UnseenConversion {
  const db = getDb();
  const at = now.toISOString();
  const rows = db.prepare(
    `SELECT strftime('%Y-%m', created_at) AS month,
            COUNT(*) AS accounts,
            SUM(supporter_since IS NOT NULL AND julianday(supporter_since) - julianday(created_at) <= ?) AS converted
     FROM users
     WHERE created_via = 'unseen' AND julianday(created_at) <= julianday(?) - ?
     GROUP BY month ORDER BY month`
  ).all(CONVERSION_WINDOW_DAYS, at, CONVERSION_WINDOW_DAYS) as Array<{ month: string; accounts: number; converted: number }>;
  const pending = countQuery(
    db,
    `SELECT COUNT(*) AS count FROM users WHERE created_via = 'unseen' AND julianday(created_at) > julianday(?) - ?`,
    at,
    CONVERSION_WINDOW_DAYS,
  );

  const accounts = rows.reduce((sum, row) => sum + row.accounts, 0);
  const converted = rows.reduce((sum, row) => sum + row.converted, 0);
  return {
    windowDays: CONVERSION_WINDOW_DAYS,
    accounts,
    converted,
    rate: rateOf(converted, accounts),
    pending,
    byMonth: rows.map((row) => ({ ...row, rate: rateOf(row.converted, row.accounts) })),
  };
}

// Metrics are only read through the dashboard, whose queries scan every event
// in the window synchronously (better-sqlite3) and freeze the whole API while
// they run. A short window keeps those scans cheap.
export const EVENT_RETENTION_DAYS = 14;

// Rare and cheap, but they record who joined and why supporters back the
// project: never purged, whatever their age.
const PERMANENT_EVENTS = ['install', 'login', 'supporter_reason'] as const satisfies readonly EventType[];

// A batch is synchronous (better-sqlite3): nothing else is served while it runs. Small batches and
// a wait after each one that deleted leave most of the time to the requests.
const EVENT_PURGE_BATCH_SIZE = 250;
const EVENT_PURGE_PAUSE_MS = 50;

/**
 * Delete events older than the retention window. The table is walked once in rowid order, a batch
 * of rows at a time, up to the first event still inside the window: the events never purged are
 * each read once a run, not once a batch, and no batch reads or deletes more than `batchSize` rows.
 */
export async function purgeOldEventsInBatches(
  daysToKeep: number = EVENT_RETENTION_DAYS,
  batchSize: number = EVENT_PURGE_BATCH_SIZE,
  pauseMs: number = EVENT_PURGE_PAUSE_MS,
): Promise<number> {
  const db = getDb();
  const cutoffDate = sinceDate(daysToKeep);
  const keepPlaceholders = PERMANENT_EVENTS.map(() => '?').join(', ');

  // Events are written in the order of their dates, so every one to purge sits before this one.
  const firstKept = db
    .prepare('SELECT rowid FROM events WHERE created_at >= ? ORDER BY created_at, rowid LIMIT 1')
    .pluck()
    .get(cutoffDate) as number | undefined;
  const end = firstKept ?? Number.MAX_SAFE_INTEGER;

  const lastRowOfBatch = db
    .prepare('SELECT rowid FROM events WHERE rowid > ? AND rowid < ? ORDER BY rowid LIMIT 1 OFFSET ?')
    .pluck();
  const deleteBatch = db.prepare(
    `DELETE FROM events
     WHERE rowid > ? AND rowid <= ? AND created_at < ? AND event NOT IN (${keepPlaceholders})`,
  );

  let total = 0;
  let after = 0;
  for (;;) {
    const last = lastRowOfBatch.get(after, end, batchSize - 1) as number | undefined;
    const { changes } = deleteBatch.run(after, last ?? end - 1, cutoffDate, ...PERMANENT_EVENTS);
    total += changes;
    if (last === undefined) return total;
    after = last;
    await new Promise<void>((resolve) => {
      if (changes > 0 && pauseMs > 0) setTimeout(resolve, pauseMs);
      else setImmediate(resolve);
    });
  }
}
