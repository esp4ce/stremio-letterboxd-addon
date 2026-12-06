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

/** What a request did upstream, reported on its `Request completed` line. */
export interface RequestUpstreamContext {
  kind: RequestKind;
  /** It refreshed a member token itself (requests that waited on another's refresh do not count). */
  tokenRefresh: boolean;
  /** Calls made with a member's token while serving it. */
  memberCalls: number;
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
  const context: RequestUpstreamContext = { kind: requestKindOf(url), tokenRefresh: false, memberCalls: 0 };
  storage.run(context, fn);
  return context;
}

/** The current request's context, or undefined outside a request (background jobs). */
export function currentRequestContext(): RequestUpstreamContext | undefined {
  return storage.getStore();
}
