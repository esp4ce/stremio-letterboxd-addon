import { LetterboxdApiError } from '../modules/letterboxd/letterboxd.client.js';
import { createChildLogger } from './logger.js';

const logger = createChildLogger('throttle');

const MAX_CONCURRENT = 6;
const MIN_INTERVAL_MS = 200; // minimum gap between request starts
// Used when a 429 does not say how long to wait.
const DEFAULT_RATE_LIMIT_PAUSE_MS = 10_000;
// Never trust a retry_after that would freeze the addon for more than this.
const MAX_RATE_LIMIT_PAUSE_MS = 5 * 60_000;

// ── Upstream rate-limit pause ────────────────────────────────────────

/**
 * Thrown instead of calling upstream while it is rate-limiting us. Upstream limits by
 * IP, so every request sent during the pause only extends the block for everyone.
 */
export class UpstreamRateLimitedError extends Error {
  constructor(public readonly retryAfterMs: number) {
    super(`Upstream is rate-limiting requests, retry in ${Math.ceil(retryAfterMs / 1000)}s`);
    this.name = 'UpstreamRateLimitedError';
  }
}

let pausedUntil = 0;

export function upstreamCooldownRemainingMs(): number {
  return Math.max(0, pausedUntil - Date.now());
}

/** Test helper: forget any running pause and pacing slot. */
export function resetUpstreamCooldown(): void {
  pausedUntil = 0;
  nextAvailableSlot = 0;
}

function retryAfterMsOf(err: LetterboxdApiError): number {
  const body = err.body;
  if (typeof body === 'object' && body !== null) {
    const seconds = (body as Record<string, unknown>)['retry_after'];
    if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0) {
      return Math.min(seconds * 1000, MAX_RATE_LIMIT_PAUSE_MS);
    }
  }
  return DEFAULT_RATE_LIMIT_PAUSE_MS;
}

function noteRateLimit(err: LetterboxdApiError): void {
  const until = Date.now() + retryAfterMsOf(err);
  if (until > pausedUntil) {
    pausedUntil = until;
    logger.warn({ pauseMs: until - Date.now() }, 'Rate limited (429), pausing upstream calls');
  }
}

/**
 * Runs one upstream call unless a rate-limit pause is running, and starts a pause
 * when the call gets a 429. No queueing: for calls that must not wait behind the
 * catalog traffic (login, token refresh).
 */
export async function guardUpstream<T>(fn: () => Promise<T>): Promise<T> {
  const remaining = upstreamCooldownRemainingMs();
  if (remaining > 0) throw new UpstreamRateLimitedError(remaining);
  try {
    return await fn();
  } catch (err) {
    if (err instanceof LetterboxdApiError && err.status === 429) noteRateLimit(err);
    throw err;
  }
}

/** A failure that says nothing about the request itself and may pass on retry. */
export function isTransientUpstreamError(err: unknown): boolean {
  if (err instanceof UpstreamRateLimitedError) return true;
  if (err instanceof LetterboxdApiError) return err.status === 429 || err.status >= 500;
  // fetch() rejects with a TypeError when the network or DNS fails.
  return err instanceof TypeError;
}

// ── Semaphore ────────────────────────────────────────────────────────

class Semaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly max: number) {}

  acquire(): Promise<void> {
    if (this.active < this.max) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.queue.push(() => {
        this.active++;
        resolve();
      });
    });
  }

  release(): void {
    this.active--;
    const next = this.queue.shift();
    if (next) next();
  }
}

// ── Interval pacer ──────────────────────────────────────────────────

let nextAvailableSlot = 0;

async function paceRequest(): Promise<void> {
  const now = Date.now();
  const wait = nextAvailableSlot - now;
  nextAvailableSlot = Math.max(now, nextAvailableSlot) + MIN_INTERVAL_MS;
  if (wait > 0) {
    await new Promise((r) => setTimeout(r, wait));
  }
}

// ── Global instances ────────────────────────────────────────────────

const semaphore = new Semaphore(MAX_CONCURRENT);

// ── Public API ──────────────────────────────────────────────────────

/**
 * Throttle for all external API calls.
 * 1. Limits concurrency via semaphore
 * 2. Paces requests with a minimum interval
 * 3. On a 429, pauses every upstream call for as long as upstream asked
 *    (instead of retrying, which kept the shared IP blocked)
 */
export async function throttled<T>(fn: () => Promise<T>): Promise<T> {
  await semaphore.acquire();
  try {
    await paceRequest();
    return await guardUpstream(fn);
  } finally {
    semaphore.release();
  }
}
