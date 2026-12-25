/**
 * What is done with a Trakt rating, decided from what Letterboxd holds of the film at that moment
 * and from what was written from Trakt for it. One rule, for a rating Follow hands over, for one a
 * Catch-Up writes, and for what a Catch-Up preview counts.
 */

/** A Trakt rating, 1 to 10, as the Rating it is written as: halved, to stars. */
export const stars = (traktRating: number): number => traktRating / 2;

/** What is kept of the film's Rating: the Trakt rating last written, and one sent that never got its answer. */
export interface RatingKnown {
  written: number | null;
  writing: number | null;
}

export interface RatingDecision {
  /** The value an earlier try sent and never heard back of, when Letterboxd holds it: it was written. */
  landed: number | null;
  /**
   * - `write`: no Rating, and none was ever written from Trakt for the film; or the Rating written
   *   from Trakt, still there, and no longer what Trakt says;
   * - `written`: the value wanted is the one an earlier try sent, found there;
   * - `left`: any other Rating, or none where one had been written, is the member's own doing; and
   *   the Rating written from Trakt that already says what Trakt says needs nothing.
   */
  outcome: 'write' | 'written' | 'left';
}

/** `held`: the Rating the film holds on Letterboxd, in stars; undefined when it holds none. */
export function decideRating(held: number | undefined, known: RatingKnown, wanted: number): RatingDecision {
  let written = known.written;
  let landed: number | null = null;
  if (known.writing !== null && held === stars(known.writing)) {
    written = known.writing;
    landed = written;
    if (written === wanted) return { landed, outcome: 'written' };
  }
  const ours = written !== null && held === stars(written);
  if (ours ? written === wanted : held !== undefined || written !== null) return { landed, outcome: 'left' };
  return { landed, outcome: 'write' };
}
