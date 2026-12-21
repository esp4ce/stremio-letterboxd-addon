import { monitorEventLoopDelay } from 'node:perf_hooks';
import { createChildLogger } from '../../lib/logger.js';

/**
 * What our calls to Cinemeta did over the last minute: how many, how each ended, how long
 * they took. Logged with how late the event loop ran over the same minute, which tells
 * Cinemeta being slow from this process being too busy to read its answers.
 */

const logger = createChildLogger('cinemeta-calls');

const LOG_EVERY_MS = 60_000;
/** The event loop is sampled this often; each sample counts this interval, removed again below. */
const LOOP_SAMPLE_MS = 20;

/** How late the loop ran beyond its sampling interval, in ms. */
function lateByMs(sampleNs: number): number {
  return Math.max(0, Math.round(sampleNs / 1e6 - LOOP_SAMPLE_MS));
}

/**
 * not_found: Cinemeta answered, without the film. http_error: it answered with an error.
 * timeout: our own limit ran out first. network_error: no answer came back at all.
 */
export type CinemetaOutcome = 'ok' | 'not_found' | 'http_error' | 'timeout' | 'network_error';

export interface CinemetaCallWindow {
  calls: number;
  ok: number;
  notFound: number;
  httpError: number;
  timeout: number;
  networkError: number;
  /** From the request leaving to its end, our wait for a connection included. */
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  /** Most calls open at the same moment. */
  peakInFlight: number;
}

type Counts = Pick<CinemetaCallWindow, 'calls' | 'ok' | 'notFound' | 'httpError' | 'timeout' | 'networkError'>;

const FIELD_OF: Record<CinemetaOutcome, Exclude<keyof Counts, 'calls'>> = {
  ok: 'ok',
  not_found: 'notFound',
  http_error: 'httpError',
  timeout: 'timeout',
  network_error: 'networkError',
};

interface OpenWindow {
  counts: Counts;
  durationsMs: number[];
  peakInFlight: number;
}

let inFlight = 0;
let window: OpenWindow = emptyWindow();

function emptyWindow(): OpenWindow {
  return {
    counts: { calls: 0, ok: 0, notFound: 0, httpError: 0, timeout: 0, networkError: 0 },
    durationsMs: [],
    peakInFlight: inFlight,
  };
}

/** Call when a request leaves for Cinemeta; call what it returns once it has ended. */
export function startCinemetaCall(): (outcome: CinemetaOutcome) => void {
  const startedAt = performance.now();
  inFlight += 1;
  window.peakInFlight = Math.max(window.peakInFlight, inFlight);
  let ended = false;
  return (outcome) => {
    if (ended) return;
    ended = true;
    inFlight -= 1;
    window.counts.calls += 1;
    window.counts[FIELD_OF[outcome]] += 1;
    window.durationsMs.push(performance.now() - startedAt);
  };
}

/** Nearest rank over durations sorted from fastest. */
function percentile(sorted: number[], p: number): number {
  return Math.round(sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? 0);
}

/** AbortSignal.timeout rejects with a TimeoutError; anything else never got an answer. */
export function cinemetaOutcomeOfError(error: unknown): CinemetaOutcome {
  return error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network_error';
}

/** The window so far, or null when no call went out; the next one starts empty. */
export function takeCinemetaCallWindow(): CinemetaCallWindow | null {
  const taken = window;
  window = emptyWindow();
  if (taken.counts.calls === 0) return null;
  const sorted = taken.durationsMs.sort((a, b) => a - b);
  return {
    ...taken.counts,
    p50Ms: percentile(sorted, 0.5),
    p95Ms: percentile(sorted, 0.95),
    maxMs: percentile(sorted, 1),
    peakInFlight: taken.peakInFlight,
  };
}

/** Logs the window every minute, when a call went out. Returns what stops it. */
export function startCinemetaCallLog(): () => void {
  const loopDelay = monitorEventLoopDelay({ resolution: LOOP_SAMPLE_MS });
  loopDelay.enable();
  takeCinemetaCallWindow();

  const timer = setInterval(() => {
    const taken = takeCinemetaCallWindow();
    if (taken) {
      logger.info({
        ...taken,
        loopDelayP99Ms: lateByMs(loopDelay.percentile(99)),
        loopDelayMaxMs: lateByMs(loopDelay.max),
      }, 'Cinemeta calls');
    }
    loopDelay.reset();
  }, LOG_EVERY_MS);
  timer.unref();

  return () => {
    clearInterval(timer);
    loopDelay.disable();
  };
}
