import { createChildLogger } from './logger.js';
import type { AdmissionKind, ConfigAdmission } from './config-admission.js';

const logger = createChildLogger('access');

const LOG_EVERY_MS = 60_000;

/** A request to a route the sites call that did not name one of them: with no origin, or another. */
export type OutsideOrigin = 'absent' | 'foreign';

/** How a human check ended: `unavailable` when the check itself could not be made, and the request went on. */
export type HumanCheckOutcome = 'passed' | 'missing' | 'refused' | 'unavailable';

/**
 * A request to a member's install URL: at an address given after the first one (`given`), at a
 * retired first address (`retired`), or at one that is retired but spared (`spared`). `refused`
 * is how many of the retired ones were not served, `lostEvents` the playback events among those,
 * and `issued` the new addresses handed out at sign-in.
 */
export type AddressCount = 'given' | 'retired' | 'spared' | 'refused' | 'lostEvents' | 'issued';

/**
 * What one window counted. Numbers by kind and by route pattern only: never a config, a member,
 * an address or a user-agent.
 */
export interface AccessWindow {
  /** Install configs, by what each was counted as; `reinstall` is how many of them were not served. */
  configs: Partial<Record<AdmissionKind | 'reinstall', number>>;
  /** Requests from outside the sites, by route. */
  outsideSites: Record<string, Partial<Record<OutsideOrigin, number>>>;
  humanChecks: Partial<Record<HumanCheckOutcome, number>>;
  addresses: Partial<Record<AddressCount, number>>;
}

const emptyWindow = (): AccessWindow => ({ configs: {}, outsideSites: {}, humanChecks: {}, addresses: {} });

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

export function countHumanCheck(outcome: HumanCheckOutcome): void {
  add(window.humanChecks, outcome);
}

export function countAddress(kind: AddressCount): void {
  add(window.addresses, kind);
}

/** The window so far, and a new one started. Null when nothing was counted. */
export function takeAccessWindow(): AccessWindow | null {
  const taken = window;
  window = emptyWindow();
  const counted = [taken.configs, taken.outsideSites, taken.humanChecks, taken.addresses].some((counts) => Object.keys(counts).length > 0);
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
