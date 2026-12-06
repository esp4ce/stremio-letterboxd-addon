import { authenticateAsApp, LetterboxdApiError } from '../modules/letterboxd/letterboxd.client.js';
import { createChildLogger } from './logger.js';
import { throttled } from './retry.js';
import { callTokenEndpoint } from './token-endpoint.js';

const logger = createChildLogger('app-client');

let appToken: string | null = null;
// Upstream accepts the token until expiresAt; a new one is asked from renewAt on. The gap
// leaves room for a renewal refused during a token endpoint block (~60 s, 6 Dec 2026):
// the token held keeps serving meanwhile.
const RENEW_BEFORE_EXPIRY_MS = 5 * 60 * 1000;
let renewAt = 0;
let expiresAt = 0;
// The token request in flight: every caller that needs a token meanwhile waits on it
// instead of asking upstream for one of its own.
let tokenRequest: Promise<string> | null = null;

async function requestAppToken(): Promise<string> {
  logger.info('Requesting new app token');
  const response = await callTokenEndpoint('client_credentials', () => authenticateAsApp());
  appToken = response.access_token;
  expiresAt = Date.now() + response.expires_in * 1000;
  renewAt = expiresAt - RENEW_BEFORE_EXPIRY_MS;
  logger.info({ expiresIn: response.expires_in }, 'App token acquired');
  return appToken;
}

export async function getAppToken(): Promise<string> {
  if (appToken && Date.now() < renewAt) return appToken;
  tokenRequest ??= requestAppToken().finally(() => {
    tokenRequest = null;
  });
  try {
    return await tokenRequest;
  } catch (err) {
    if (appToken && Date.now() < expiresAt) return appToken;
    throw err;
  }
}

export async function callWithAppToken<T>(
  fn: (token: string) => Promise<T>
): Promise<T> {
  const token = await getAppToken();
  try {
    return await throttled(() => fn(token));
  } catch (err) {
    if (err instanceof LetterboxdApiError && err.status === 401) {
      logger.info('App token expired (401), refreshing');
      // Another request may already have replaced the rejected token.
      if (appToken === token) appToken = null;
      const newToken = await getAppToken();
      return throttled(() => fn(newToken));
    }
    throw err;
  }
}
