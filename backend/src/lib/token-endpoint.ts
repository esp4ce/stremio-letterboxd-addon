// From the package itself: letterboxd.client.ts paces its member clients through this file.
import { LetterboxdApiError as UpstreamError } from '@esp4ce/letterboxd-client';
import { createChildLogger } from './logger.js';
import { currentRequestContext } from './request-context.js';

const logger = createChildLogger('token-endpoint');

/**
 * Every call to upstream's token endpoint (member refresh, sign-in, app token) goes
 * through here: upstream limits that one endpoint far more strictly than the others.
 *
 * Measured in prod (5–6 Dec 2026): a Cloudflare block starts around 10 calls a minute
 * and lasts ~60 s (p50 59 s), whatever its `retry_after: 30` says. Calls made during the
 * block fail anyway, so none is sent until it is over: the 429 is answered here at once.
 */
export const TOKEN_ENDPOINT_BLOCK_MS = 60_000;

let blockedUntil = 0;

/**
 * Measured in prod (6 Dec 2026): blocks follow 9–12 calls sent in the previous 60 s
 * (p50 10), whatever their grant. At most 9 are sent in any 60 s; a call that would
 * be the 10th waits a few seconds for a slot, or is refused at once like a blocked one.
 */
export const TOKEN_CALLS_PER_MINUTE = 9;
export const TOKEN_CALL_MAX_WAIT_MS = 5_000;
const WINDOW_MS = 60_000;
/** When each call was, or is due to be, sent: the last minute's and those waiting. */
let slots: number[] = [];

/** The time this call may be sent at, its slot reserved; null when too far off. */
function reserveSlot(now: number): number | null {
  slots = slots.filter((at) => at > now - WINDOW_MS);
  const at =
    slots.length < TOKEN_CALLS_PER_MINUTE ? now : slots[slots.length - TOKEN_CALLS_PER_MINUTE]! + WINDOW_MS;
  if (at - now > TOKEN_CALL_MAX_WAIT_MS) return null;
  slots.push(at);
  return at;
}

/** The 429 a caller sees, its `retry_after` set to what is left of the block. */
function blocked(until = blockedUntil): UpstreamError {
  const seconds = Math.max(1, Math.ceil((until - Date.now()) / 1000));
  return new UpstreamError(429, 'Too Many Requests', { retry_after: seconds }, 'token');
}

export type TokenGrant = 'refresh_token' | 'password' | 'client_credentials';

type Outcome = 'ok' | 'rate_limited' | 'blocked' | 'held' | 'invalid_grant' | 'error';

function outcomeOf(err: unknown): Outcome {
  if (!(err instanceof UpstreamError)) return 'error';
  if (err.status === 429) return 'rate_limited';
  const body = err.body;
  const code = typeof body === 'object' && body !== null ? (body as Record<string, unknown>)['error'] : undefined;
  return code === 'invalid_grant' ? 'invalid_grant' : 'error';
}

/**
 * One line per call, successful or not: the grant, how it went, and the kind of request
 * that needed it ('background' outside a request). No member identity.
 */
function logCall(grant: TokenGrant, outcome: Outcome, startedAt: number): void {
  const trigger = currentRequestContext()?.kind ?? 'background';
  logger.info({ grant, outcome, trigger, ms: Date.now() - startedAt }, 'Token endpoint call');
}

export async function callTokenEndpoint<T>(grant: TokenGrant, fn: () => Promise<T>): Promise<T> {
  const startedAt = Date.now();
  if (startedAt < blockedUntil) {
    logCall(grant, 'blocked', startedAt);
    throw blocked();
  }
  const slot = reserveSlot(startedAt);
  if (slot === null) {
    logCall(grant, 'held', startedAt);
    throw blocked(slots[slots.length - TOKEN_CALLS_PER_MINUTE]! + WINDOW_MS);
  }
  if (slot > startedAt) {
    await new Promise((resolve) => setTimeout(resolve, slot - startedAt));
    // Upstream may have started a block while this call waited.
    if (Date.now() < blockedUntil) {
      logCall(grant, 'blocked', startedAt);
      throw blocked();
    }
  }
  try {
    const result = await fn();
    logCall(grant, 'ok', startedAt);
    const context = currentRequestContext();
    if (context && grant === 'refresh_token') context.tokenRefresh = true;
    return result;
  } catch (err) {
    logCall(grant, outcomeOf(err), startedAt);
    if (!(err instanceof UpstreamError && err.status === 429)) throw err;
    blockedUntil = Date.now() + TOKEN_ENDPOINT_BLOCK_MS;
    throw blocked();
  }
}
