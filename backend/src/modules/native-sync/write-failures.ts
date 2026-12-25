import { SessionExpiredError } from '../stremio/user-client.service.js';
import { ResolverUnavailableError } from './film-resolver.js';
import { UpstreamError } from '../letterboxd/letterboxd.client.js';

// How a write made in the background fails, and how long it is tried again: shared by the Native
// Sync queue and by what else is written upstream one at a time.

export const RETRY_DELAYS_MS = [60_000, 300_000, 1_800_000];
export const ENTITLEMENT_RETRY_MS = 30 * 60 * 1000;
export const ENTITLEMENT_GIVE_UP_MS = 24 * 60 * 60 * 1000;
/** How often a Follow viewing that waits for the member to sign in to Letterboxd again is tried. */
export const SESSION_RETRY_MS = 60 * 60 * 1000;
/** What a Follow viewing waits with while the member's Letterboxd session is expired. */
export const WAITING_FOR_SESSION = 'session_expired';
/** How long it waits, from the moment it was queued; past that it is given up, and the viewing is left to a Catch-Up. */
export const SESSION_GIVE_UP_MS = 30 * 24 * 60 * 60 * 1000;

export class TerminalError extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}
export class RetryableError extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

/** What a failed write is: one that will fail the same way again, or one worth trying again. */
export function classify(err: unknown): TerminalError | RetryableError {
  if (err instanceof TerminalError || err instanceof RetryableError) return err;
  if (err instanceof SessionExpiredError) return new TerminalError('token_revoked');
  if (err instanceof ResolverUnavailableError) return new RetryableError('resolver_unavailable');
  if (err instanceof UpstreamError) {
    if (err.status === 401) return new TerminalError('token_revoked');
    if (err.status === 403) return new TerminalError('forbidden');
    // Any other client error will fail the same way again; film_not_found is decided at resolution only.
    if (err.status >= 400 && err.status < 500 && err.status !== 429) return new TerminalError('rejected');
  }
  return new RetryableError('upstream_error');
}
