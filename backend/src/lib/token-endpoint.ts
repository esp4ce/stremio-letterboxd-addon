// From the package itself: letterboxd.client.ts paces its member clients through this file.
import { LetterboxdApiError as UpstreamError, paceTokenCall, TokenPaceError } from '@esp4ce/letterboxd-client';
import { createChildLogger } from './logger.js';
import { currentRequestContext } from './request-context.js';

const logger = createChildLogger('token-endpoint');

/**
 * Every call to upstream's token endpoint (member refresh, sign-in, app token) goes through here:
 * upstream limits that one endpoint far more strictly than the others, and the package paces the
 * calls made to it. A call it does not let through fails at once, as a 429.
 */
export { TOKEN_ENDPOINT_BLOCK_MS, TOKEN_CALLS_PER_MINUTE, TOKEN_CALL_MAX_WAIT_MS } from '@esp4ce/letterboxd-client';

export type TokenGrant = 'refresh_token' | 'password' | 'client_credentials';

type Outcome = 'ok' | 'rate_limited' | 'blocked' | 'held' | 'invalid_grant' | 'error';

function outcomeOf(err: unknown): Outcome {
  if (err instanceof TokenPaceError) return err.pace;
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

/** `priority` is passed on to the package's pace as it is. */
export async function callTokenEndpoint<T>(grant: TokenGrant, fn: () => Promise<T>, options: { priority?: boolean } = {}): Promise<T> {
  const startedAt = Date.now();
  try {
    const result = await paceTokenCall(fn, options);
    logCall(grant, 'ok', startedAt);
    const context = currentRequestContext();
    if (context && grant === 'refresh_token') context.tokenRefresh = true;
    return result;
  } catch (err) {
    logCall(grant, outcomeOf(err), startedAt);
    throw err;
  }
}
