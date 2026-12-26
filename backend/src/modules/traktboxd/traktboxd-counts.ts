import { createChildLogger } from '../../lib/logger.js';

const logger = createChildLogger('traktboxd');

const LOG_EVERY_MS = 5 * 60_000;

/**
 * What is counted of Follow here: handovers of viewings taken from the Traktboxd service
 * (`handovers`) and refused (`refused`), the viewings they held (`viewings`), and what became of
 * each in the queue: written, dropped unwritten, left to wait for the member's Letterboxd session,
 * tried again later, or failed. Of the Trakt ratings it hands over: how many were taken
 * (`ratings`), and what became of each: written as a Rating, left because the film's Rating is the
 * member's own or already that one, dropped for a member no longer written for, or given up.
 */
export type FollowCount = 'handovers' | 'refused' | 'viewings' | 'written' | 'dropped' | 'waiting' | 'retried' | 'failed' | 'ratings' | 'ratingsWritten' | 'ratingsLeft' | 'ratingsDropped' | 'ratingsFailed';

/**
 * What is counted of Catch-Up here: plans taken (`plansHeld`), writes made by kind, skipped and
 * failed, the Ratings dropped from a run as its member turned their writing off
 * (`ratingsDropped`), runs finished and stopped, and the turns of the worker a run could not use because
 * Catch-Up was not open (`turnsHeld`).
 */
export type CatchUpCount = 'plansHeld' | 'diaryEntries' | 'watchFlags' | 'ratings' | 'ratingsDropped' | 'skipped' | 'failed' | 'runsFinished' | 'runsStopped' | 'turnsHeld';

/** What one window counted. Numbers under fixed names only: never a member, a film or a day. */
export interface TraktboxdWindow {
  follow?: Partial<Record<FollowCount, number>>;
  catchUp?: Partial<Record<CatchUpCount, number>>;
}

let window: TraktboxdWindow = {};

export function countFollow(what: FollowCount, by = 1): void {
  if (by <= 0) return;
  const counts = (window.follow ??= {});
  counts[what] = (counts[what] ?? 0) + by;
}

export function countCatchUp(what: CatchUpCount, by = 1): void {
  if (by <= 0) return;
  const counts = (window.catchUp ??= {});
  counts[what] = (counts[what] ?? 0) + by;
}

/** The window so far, and a new one started. Null when nothing was counted. */
export function takeTraktboxdWindow(): TraktboxdWindow | null {
  const taken = window;
  window = {};
  return Object.keys(taken).length > 0 ? taken : null;
}

/** Logs the window every 5 minutes, when something was counted. Returns what stops it. */
export function startTraktboxdLog(): () => void {
  takeTraktboxdWindow();
  const timer = setInterval(() => {
    const taken = takeTraktboxdWindow();
    if (taken) logger.info(taken, 'Traktboxd');
  }, LOG_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
