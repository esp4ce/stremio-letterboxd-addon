import { AsyncLocalStorage } from 'node:async_hooks';

/** The kind of incoming request behind an upstream call. Never who made it. */
export type RequestKind =
  | 'catalog'
  | 'catalog-public'
  | 'meta'
  | 'stream'
  | 'manifest'
  | 'action'
  | 'login'
  | 'resolve-list'
  | 'billing'
  | 'other';

/**
 * What a set of upstream calls cost, in whole milliseconds. Calls run in parallel, so a sum can
 * exceed the time the request took: the largest single wait and call are kept beside it.
 */
export interface UpstreamTimings {
  /** Calls that got their turn and were made. A call retried after a 429 is still one call. */
  calls: number;
  /** Time spent waiting for a turn (a free slot, then the pace between calls), dropped calls included. */
  waitMs: number;
  maxWaitMs: number;
  /**
   * Time upstream took to answer, every attempt added up, the pauses between attempts left out.
   * A member call that has to renew its session first counts that renewal in.
   */
  callMs: number;
  maxCallMs: number;
  /** Attempts made again after a 429. */
  retries: number;
  /** Optional calls given up because no slot came free in time: never made. */
  dropped: number;
}

export function newUpstreamTimings(): UpstreamTimings {
  return { calls: 0, waitMs: 0, maxWaitMs: 0, callMs: 0, maxCallMs: 0, retries: 0, dropped: 0 };
}

/** The fields a request's upstream timings add to its completion line: none when it called nothing. */
export function upstreamTimingsForLog(timings: UpstreamTimings): Record<string, number> {
  if (timings.calls === 0 && timings.dropped === 0) return {};
  return {
    upstreamCalls: timings.calls,
    upstreamWaitMs: timings.waitMs,
    upstreamMaxWaitMs: timings.maxWaitMs,
    upstreamCallMs: timings.callMs,
    upstreamMaxCallMs: timings.maxCallMs,
    ...(timings.retries > 0 && { upstreamRetries: timings.retries }),
    ...(timings.dropped > 0 && { upstreamDropped: timings.dropped }),
  };
}

/** What a request did upstream, reported on its `Request completed` line. */
export interface RequestUpstreamContext {
  kind: RequestKind;
  /** It refreshed a member token itself (requests that waited on another's refresh do not count). */
  tokenRefresh: boolean;
  /** Calls made with a member's token while serving it. */
  memberCalls: number;
  /**
   * The calls it started itself. A request served by a fetch another request had already
   * started shows none.
   */
  upstream: UpstreamTimings;
}

const storage = new AsyncLocalStorage<RequestUpstreamContext>();

export function requestKindOf(url: string): RequestKind {
  const path = url.split('?')[0] ?? '';
  if (/^\/stremio\/[^/]+\/catalog\//.test(path)) return 'catalog';
  if (/^\/stremio\/[^/]+\/meta\//.test(path)) return 'meta';
  if (/^\/stremio\/[^/]+\/stream\//.test(path)) return 'stream';
  if (/^\/stremio\/[^/]+\/manifest\.json$/.test(path)) return 'manifest';
  if (path.startsWith('/stremio/')) return 'action';
  if (path === '/auth/login') return 'login';
  if (path.startsWith('/letterboxd/')) return 'resolve-list';
  if (path.startsWith('/billing/')) return 'billing';
  if (/^\/[^/]+\/catalog\//.test(path)) return 'catalog-public';
  return 'other';
}

/** Runs fn (the rest of the request) with a fresh upstream context, and returns it. */
export function enterRequestContext(url: string, fn: () => void): RequestUpstreamContext {
  const context: RequestUpstreamContext = { kind: requestKindOf(url), tokenRefresh: false, memberCalls: 0, upstream: newUpstreamTimings() };
  storage.run(context, fn);
  return context;
}

/** The current request's context, or undefined outside a request (background jobs). */
export function currentRequestContext(): RequestUpstreamContext | undefined {
  return storage.getStore();
}
