import { LetterboxdApiError } from '../modules/letterboxd/letterboxd.client.js';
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

/** The 429 a caller sees, its `retry_after` set to what is left of the block. */
function blocked(): LetterboxdApiError {
  const seconds = Math.ceil((blockedUntil - Date.now()) / 1000);
  return new LetterboxdApiError(429, 'Too Many Requests', { retry_after: seconds }, '/auth/token');
}

export type TokenGrant = 'refresh_token' | 'password' | 'client_credentials';

type Outcome = 'ok' | 'rate_limited' | 'blocked' | 'invalid_grant' | 'error';

function outcomeOf(err: unknown): Outcome {
  if (!(err instanceof LetterboxdApiError)) return 'error';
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
  try {
    const result = await fn();
    logCall(grant, 'ok', startedAt);
    const context = currentRequestContext();
    if (context && grant === 'refresh_token') context.tokenRefresh = true;
    return result;
  } catch (err) {
    logCall(grant, outcomeOf(err), startedAt);
    if (!(err instanceof LetterboxdApiError && err.status === 429)) throw err;
    blockedUntil = Date.now() + TOKEN_ENDPOINT_BLOCK_MS;
    throw blocked();
  }
}
