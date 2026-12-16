import { relayConfig } from '../../config/index.js';

/**
 * Relay Client: the main backend's only way to the Unseen relay, which alone
 * holds Stremio keys (ADR 0005). Calls carry the service secret.
 */
export class RelayUnavailableError extends Error {
  constructor() {
    super('Unseen relay unavailable');
    this.name = 'RelayUnavailableError';
  }
}

async function callRelay<T>(path: string, body?: unknown): Promise<T> {
  const { url, serviceSecret } = relayConfig;
  if (!url || !serviceSecret) throw new RelayUnavailableError();

  let response: Response;
  try {
    response = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${serviceSecret}`,
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new RelayUnavailableError();
  }
  if (!response.ok) throw new RelayUnavailableError();
  return (await response.json()) as T;
}

export interface StremioLinkCode {
  code: string;
  link: string;
  qrcode: string;
}

export function createStremioLinkCode(): Promise<StremioLinkCode> {
  return callRelay<StremioLinkCode>('/stremio/link-codes');
}

export type StremioLinkStatus = { status: 'pending' } | { status: 'linked'; stremioUserId: string };

export function readStremioLink(code: string): Promise<StremioLinkStatus> {
  return callRelay<StremioLinkStatus>('/stremio/links', { code });
}
