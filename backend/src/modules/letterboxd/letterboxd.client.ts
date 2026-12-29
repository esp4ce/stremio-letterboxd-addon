import {
  createAuthenticatedClient as createUnpacedClient,
  LetterboxdApiError as UpstreamError,
  refreshAccessToken,
  type AuthenticatedClient,
  type TokenResponse,
} from '@esp4ce/letterboxd-client';
import { callTokenEndpoint } from '../../lib/token-endpoint.js';

export * from '@esp4ce/letterboxd-client';
// The backend names upstream failures neutrally.
export { LetterboxdApiError as UpstreamError } from '@esp4ce/letterboxd-client';

/** Whether upstream answered that it no longer takes the refresh token it was sent. */
export function isRejectedGrant(err: unknown): boolean {
  return (
    err instanceof UpstreamError &&
    (err.status === 400 || err.status === 401) &&
    typeof err.body === 'object' &&
    err.body !== null &&
    (err.body as Record<string, unknown>)['error'] === 'invalid_grant'
  );
}

/**
 * A member's client whose renewal on a 401 goes through the token-endpoint pace, like every
 * other token call: left to itself, the package renews around it.
 *
 * The calls of one client answered 401 together share one renewal: left to itself, the package
 * asks for one per call. And a refresh token upstream rejected is not sent again by this client:
 * `rejected` is told of it once, and every call then fails with the error it gives back, or with
 * upstream's own when it gives none.
 */
export function createAuthenticatedClient(
  accessToken: string,
  refreshToken: string,
  memberId: string,
  onTokenRefresh?: (newTokens: TokenResponse) => void,
  options: { priority?: () => boolean; rejected?: (refreshToken: string) => Error | null } = {},
): AuthenticatedClient {
  let renewal: { token: string; tokens: Promise<TokenResponse> } | undefined;
  let rejection: { token: string; error: unknown } | undefined;

  return createUnpacedClient(accessToken, refreshToken, memberId, onTokenRefresh, (token) => {
    if (rejection?.token === token) return Promise.reject(rejection.error);
    if (renewal?.token === token) return renewal.tokens;
    const tokens = callTokenEndpoint('refresh_token', () => refreshAccessToken(token), { priority: options.priority?.() })
      .catch((err: unknown) => {
        if (!isRejectedGrant(err) || !options.rejected) throw err;
        rejection = { token, error: options.rejected(token) ?? err };
        throw rejection.error;
      })
      .finally(() => {
        if (renewal?.tokens === tokens) renewal = undefined;
      });
    renewal = { token, tokens };
    return tokens;
  });
}
