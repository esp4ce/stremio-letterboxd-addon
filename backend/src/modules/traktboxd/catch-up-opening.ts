import { createChildLogger } from '../../lib/logger.js';
import { readTraktboxdOpenings } from './traktboxd-client.js';
import { countCatchUp } from './traktboxd-counts.js';

const logger = createChildLogger('traktboxd-catch-up-opening');

/**
 * How long what the service said of Catch-Up serves the worker before it is asked again, in ms.
 * `open`: a few seconds, so that a turn's writes and those of the next turns cost one question,
 * and a Catch-Up closed for everyone stops being written within that time. `notOpen`: a minute for
 * a "closed", and for a service that did not say, so that one that cannot be reached is not waited
 * for at every turn.
 */
export const catchUpOpeningPace = { openMs: 10_000, notOpenMs: 60_000 };

/** What the service last said, and when. `said`: null while it has not been asked since the start. */
let kept: { open: boolean; at: number } | null = null;
/** What the log last said of the writing: it says so again only when that changes. */
let told: 'open' | 'closed' | 'unknown' | null = null;

/** What a restart leaves of it: nothing. The service is asked before the first write. */
export function forgetCatchUpOpening(): void {
  kept = null;
  told = null;
}

/**
 * Whether a Catch-Up may be written now: the Traktboxd service is asked whether Catch-Up is open
 * for everyone, and only its own "open" lets a write be made. Closed, unreachable, without that
 * answer (a service published before it could give it) or answering anything else: nothing is
 * written, and the runs keep their queues as they are until it says open. Follow is not asked
 * about here, and nothing of it waits on this.
 */
export async function catchUpIsOpen(): Promise<boolean> {
  const now = Date.now();
  if (kept && now - kept.at < (kept.open ? catchUpOpeningPace.openMs : catchUpOpeningPace.notOpenMs)) {
    if (!kept.open) countCatchUp('turnsHeld');
    return kept.open;
  }
  const { catchUp } = await readTraktboxdOpenings();
  kept = { open: catchUp === 'open', at: Date.now() };
  if (catchUp !== told) {
    // Said when it changes, never turn by turn: why the writing waits, and nothing of any member.
    if (catchUp !== 'open') logger.info({ catchUp }, 'Catch-Up writing waits: Catch-Up is not open');
    else if (told !== null) logger.info({}, 'Catch-Up writing goes on: Catch-Up is open');
    told = catchUp;
  }
  if (!kept.open) countCatchUp('turnsHeld');
  return kept.open;
}
