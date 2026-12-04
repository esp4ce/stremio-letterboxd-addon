import { LetterboxdApiError } from '../modules/letterboxd/letterboxd.client.js';
import { createChildLogger } from './logger.js';

const logger = createChildLogger('throttle');

const MAX_RETRIES = 3;
const RETRY_BASE_DELAY = 1000;
const MAX_CONCURRENT = 6;
const MIN_INTERVAL_MS = 200; // minimum gap between request starts

// ── Rate-limit retry ─────────────────────────────────────────────────

/**
 * Retries a call that got a 429, with exponential backoff (1s, 2s, 4s).
 *
 * Upstream's rate limit is partial: only the requests over the limit get a 429, so a
 * retry a moment later usually goes through. Pausing every call on a 429 instead
 * turned that partial limit into an outage.
 */
export async function withRateLimitRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof LetterboxdApiError && err.status === 429 && attempt < MAX_RETRIES) {
        const delay = RETRY_BASE_DELAY * Math.pow(2, attempt);
        logger.warn({ attempt, delay }, 'Rate limited (429), retrying');
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      throw err;
    }
  }
}

/** A failure that says nothing about the request itself and may pass on retry. */
export function isTransientUpstreamError(err: unknown): boolean {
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
 * Throttle + retry for all external API calls.
 * 1. Limits concurrency via semaphore
 * 2. Paces requests with a minimum interval
 * 3. Retries on 429 with exponential backoff
 */
export async function throttled<T>(fn: () => Promise<T>): Promise<T> {
  await semaphore.acquire();
  try {
    await paceRequest();
    return await withRateLimitRetry(fn);
  } finally {
    semaphore.release();
  }
}
