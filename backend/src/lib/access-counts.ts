import { createChildLogger } from './logger.js';
import type { AdmissionKind, ConfigAdmission } from './config-admission.js';

const logger = createChildLogger('access');

const LOG_EVERY_MS = 60_000;

/** A request to a route the sites call that did not name one of them: with no origin, or another. */
export type OutsideOrigin = 'absent' | 'foreign';

/**
 * What one window counted. Numbers by kind and by route pattern only: never a config, a member,
 * an address or a user-agent.
 */
export interface AccessWindow {
  /** Install configs, by what each was counted as; `reinstall` is how many of them were not served. */
  configs: Partial<Record<AdmissionKind | 'reinstall', number>>;
  /** Requests from outside the sites, by route. */
  outsideSites: Record<string, Partial<Record<OutsideOrigin, number>>>;
}

const emptyWindow = (): AccessWindow => ({ configs: {}, outsideSites: {} });

let window = emptyWindow();

const add = <K extends string>(counts: Partial<Record<K, number>>, key: K) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

export function countConfigAdmission(kind: AdmissionKind, outcome: ConfigAdmission['outcome']): void {
  add(window.configs, kind);
  if (outcome === 'reinstall') add(window.configs, 'reinstall');
}

export function countOutsideRequest(route: string, origin: OutsideOrigin): void {
  add((window.outsideSites[route] ??= {}), origin);
}

/** The window so far, and a new one started. Null when nothing was counted. */
export function takeAccessWindow(): AccessWindow | null {
  const taken = window;
  window = emptyWindow();
  const counted = [taken.configs, taken.outsideSites].some((counts) => Object.keys(counts).length > 0);
  return counted ? taken : null;
}

/** Logs the window every minute, when something was counted. Returns what stops it. */
export function startAccessLog(): () => void {
  takeAccessWindow();
  const timer = setInterval(() => {
    const taken = takeAccessWindow();
    if (taken) logger.info(taken, 'Access');
  }, LOG_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
