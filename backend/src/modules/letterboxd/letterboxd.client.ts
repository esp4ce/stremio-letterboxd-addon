import {
  createAuthenticatedClient as createUnpacedClient,
  refreshAccessToken,
  type AuthenticatedClient,
  type TokenResponse,
} from '@esp4ce/letterboxd-client';
import { callTokenEndpoint } from '../../lib/token-endpoint.js';

export * from '@esp4ce/letterboxd-client';
// The backend names upstream failures neutrally.
export { LetterboxdApiError as UpstreamError } from '@esp4ce/letterboxd-client';

/**
 * A member's client whose renewal on a 401 goes through the token-endpoint pace, like every
 * other token call: left to itself, the package renews around it.
 */
export function createAuthenticatedClient(
  accessToken: string,
  refreshToken: string,
  memberId: string,
  onTokenRefresh?: (newTokens: TokenResponse) => void,
  options: { priority?: () => boolean } = {},
): AuthenticatedClient {
  return createUnpacedClient(accessToken, refreshToken, memberId, onTokenRefresh, (token) =>
    callTokenEndpoint('refresh_token', () => refreshAccessToken(token), { priority: options.priority?.() }),
  );
}
