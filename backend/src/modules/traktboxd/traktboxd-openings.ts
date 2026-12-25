import { readTraktboxdOpenings, type TraktboxdOpenings } from './traktboxd-client.js';

/**
 * How long what the service said of Follow and Catch-Up is told to visitors before it is asked
 * again, in ms: a visitor of the site does not cost the service a call. What it did not say is
 * kept as long, and no longer: a service that is down is not asked by every visitor either.
 */
const KEPT_MS = 30_000;

let kept: { said: TraktboxdOpenings; at: number } | null = null;
let asking: Promise<TraktboxdOpenings> | null = null;

/** Drops what is kept, so the service is asked again at the next reading. */
export function forgetTraktboxdOpenings(): void {
  kept = null;
  asking = null;
}

/**
 * Whether Follow and Catch-Up are open, as visitors of the Traktboxd site are told: the service's
 * last answer while it is less than 30 s old, and one question for all who come together. Never
 * for a decision about a write: that asks the service itself (readTraktboxdOpenings).
 */
export function traktboxdOpeningsForVisitors(): Promise<TraktboxdOpenings> {
  if (kept && Date.now() - kept.at < KEPT_MS) return Promise.resolve(kept.said);
  if (asking) return asking;
  const question: Promise<TraktboxdOpenings> = readTraktboxdOpenings()
    .then((said) => {
      // Forgotten in the meantime: this answer is given to who asked, and kept for nobody.
      if (asking === question) kept = { said, at: Date.now() };
      return said;
    })
    .finally(() => {
      if (asking === question) asking = null;
    });
  asking = question;
  return question;
}
