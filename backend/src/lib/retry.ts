import { UpstreamError } from '../modules/letterboxd/letterboxd.client.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createChildLogger } from './logger.js';
import { currentRequestContext, newUpstreamTimings, type UpstreamTimings } from './request-context.js';

const logger = createChildLogger('throttle');

const MAX_RETRIES = 3;
const RETRY_BASE_DELAY = 1000;
const MAX_CONCURRENT = 6;
const MIN_INTERVAL_MS = 200; // minimum gap between request starts
// How long an optional call waits for a slot before it is dropped.
const OPTIONAL_SLOT_WAIT_MS = 1_500;

// ── Rate-limit retry ─────────────────────────────────────────────────

/**
 * Retries a call that got a 429, with exponential backoff (1s, 2s, 4s).
 *
 * Upstream's rate limit is partial: only the requests over the limit get a 429, so a
 * retry a moment later usually goes through. Pausing every call on a 429 instead
 * turned that partial limit into an outage.
 */
export async function withRateLimitRetry<T>(fn: () => Promise<T>, onRetry?: () => void): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof UpstreamError && err.status === 429 && attempt < MAX_RETRIES) {
        const delay = RETRY_BASE_DELAY * Math.pow(2, attempt);
        logger.warn({ attempt, delay }, 'Rate limited (429), retrying');
        onRetry?.();
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      throw err;
    }
  }
}

/** A failure that says nothing about the request itself and may pass on retry. */
export function isTransientUpstreamError(err: unknown): boolean {
  if (err instanceof UpstreamError) return err.status === 429 || err.status >= 500;
  // fetch() rejects with a TypeError when the network or DNS fails.
  return err instanceof TypeError;
}

// ── Optional calls ───────────────────────────────────────────────────

const optionalContext = new AsyncLocalStorage<true>();

/**
 * Runs fn with every upstream call it makes marked optional: extras a response can do
 * without (a film page's rating badge, reviews, link). An optional call gives up on a
 * 429 at once, so the rate limit is left to the catalogs a member's board needs.
 */
export function optionalUpstream<T>(fn: () => Promise<T>): Promise<T> {
  return optionalContext.run(true, fn);
}

const isOptional = () => optionalContext.getStore() === true;

// ── Semaphore ────────────────────────────────────────────────────────

/** An optional call found every slot taken by calls a member waits for: it was not made, and nothing failed. */
export class NoFreeSlotError extends Error {
  constructor() {
    super('Optional upstream call dropped: no free slot');
    this.name = 'NoFreeSlotError';
  }
}

/** A free slot goes to a waiting needed call first, then to an optional one. */
class Semaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];
  private readonly optionalQueue: Array<() => void> = [];
  /** The most calls seen waiting for a slot at once since it was last read. */
  private maxQueued = 0;

  constructor(private readonly max: number) {}

  acquire(optional = false): Promise<void> {
    if (this.active < this.max) {
      this.active++;
      return Promise.resolve();
    }
    this.maxQueued = Math.max(this.maxQueued, this.queue.length + this.optionalQueue.length + 1);
    if (!optional) {
      return new Promise((resolve) => {
        this.queue.push(() => {
          this.active++;
          resolve();
        });
      });
    }
    // An optional call that cannot get a slot soon is dropped: the response it belongs
    // to answers without it rather than keep the member waiting.
    return new Promise((resolve, reject) => {
      const grant = () => {
        clearTimeout(timer);
        this.active++;
        resolve();
      };
      const timer = setTimeout(() => {
        const index = this.optionalQueue.indexOf(grant);
        if (index !== -1) this.optionalQueue.splice(index, 1);
        reject(new NoFreeSlotError());
      }, OPTIONAL_SLOT_WAIT_MS);
      this.optionalQueue.push(grant);
    });
  }

  release(): void {
    this.active--;
    const next = this.queue.shift() ?? this.optionalQueue.shift();
    if (next) next();
  }

  takeMaxQueued(): number {
    const max = this.maxQueued;
    this.maxQueued = 0;
    return max;
  }

  /** Calls holding a slot at this moment. */
  get inFlight(): number {
    return this.active;
  }

  /** Calls waiting for a slot at this moment. */
  get waiting(): number {
    return this.queue.length + this.optionalQueue.length;
  }

  /** No call holds a slot, and none waits for one. */
  get idle(): boolean {
    return this.active === 0 && this.queue.length === 0 && this.optionalQueue.length === 0;
  }
}

// ── Interval pacer ──────────────────────────────────────────────────

let nextAvailableSlot = 0;

async function paceRequest(): Promise<void> {
  // Monotonic: a wall-clock jump (time sync) must not stall or burst every upstream call.
  const now = performance.now();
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
 * 3. Retries on 429 with exponential backoff — except optional calls (see optionalUpstream),
 *    which also wait behind needed ones for a slot
 */
export async function throttled<T>(fn: () => Promise<T>): Promise<T> {
  const optional = isOptional();
  // Read before the first await: the tallies of the request that asked, and of the period.
  const request = currentRequestContext()?.upstream;
  const tallies = request ? [request, period.request] : [period.background];
  const asked = performance.now();
  const noteWait = () => {
    const waited = Math.round(performance.now() - asked);
    for (const tally of tallies) {
      tally.waitMs += waited;
      tally.maxWaitMs = Math.max(tally.maxWaitMs, waited);
    }
  };
  try {
    await semaphore.acquire(optional);
  } catch (err) {
    noteWait();
    for (const tally of tallies) tally.dropped++;
    throw err;
  }
  try {
    await paceRequest();
    noteWait();
    for (const tally of tallies) tally.calls++;
    let took = 0;
    // Each attempt is timed alone: the pause before a retry is ours, not upstream's.
    const attempt = async () => {
      const started = performance.now();
      try {
        return await fn();
      } finally {
        took += performance.now() - started;
      }
    };
    try {
      return await (optional ? attempt() : withRateLimitRetry(attempt, () => tallies.forEach((tally) => tally.retries++)));
    } finally {
      const ms = Math.round(took);
      for (const tally of tallies) {
        tally.callMs += ms;
        tally.maxCallMs = Math.max(tally.maxCallMs, ms);
      }
    }
  } finally {
    semaphore.release();
  }
}

// ── Timings of the period ───────────────────────────────────────────

const TIMINGS_LOG_INTERVAL_MS = 60_000;

/** Calls made for a request, and calls made by background work, which shares the same slots. */
const period = { request: newUpstreamTimings(), background: newUpstreamTimings() };

export type UpstreamTimingsLine = UpstreamTimings & {
  /** `none`: no call started or ended in the period, yet some were in flight or waiting. */
  source: 'request' | 'background' | 'none';
  /** The most calls seen waiting for a slot at once in the period. */
  maxQueued: number;
  /** Calls holding a slot, and calls waiting for one, at the moment of reading. */
  inFlight: number;
  waiting: number;
};

/**
 * What upstream calls cost since this was last asked, one entry per source that called. Numbers
 * only. A call still running adds its time to the period it ends in.
 */
export function takeUpstreamTimings(): UpstreamTimingsLine[] {
  const gauges = { maxQueued: semaphore.takeMaxQueued(), inFlight: semaphore.inFlight, waiting: semaphore.waiting };
  const lines: UpstreamTimingsLine[] = [];
  for (const source of ['request', 'background'] as const) {
    const tally = period[source];
    if (Object.values(tally).some((value) => value > 0)) lines.push({ source, ...tally, ...gauges });
    // Emptied in place: calls in flight hold this tally and still have their time to add.
    Object.assign(tally, newUpstreamTimings());
  }
  // Every slot held through the whole period: nothing started or ended, and that is worth a line.
  if (lines.length === 0 && Object.values(gauges).some((value) => value > 0)) {
    lines.push({ source: 'none', ...newUpstreamTimings(), ...gauges });
  }
  return lines;
}

export function logUpstreamTimings(): void {
  for (const line of takeUpstreamTimings()) logger.info(line, 'Upstream calls');
}

let timingsLog: ReturnType<typeof setInterval> | null = null;

/** Logs the period's upstream timings every minute, and nothing in a minute when upstream was left alone. */
export function startUpstreamTimingsLog(): void {
  if (timingsLog) return;
  timingsLog = setInterval(logUpstreamTimings, TIMINGS_LOG_INTERVAL_MS);
  timingsLog.unref();
}

/**
 * Whether nobody is calling upstream at this moment: no call in flight, none waiting. Background
 * work that could do more in its turn asks this first, and does more only then.
 */
export function upstreamIsFree(): boolean {
  return semaphore.idle;
}
