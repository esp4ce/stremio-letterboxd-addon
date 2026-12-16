import { relayConfig } from '../../config/index.js';

/**
 * Relay Client: the main backend's only way to the Unseen relay, which alone
 * holds Stremio keys and Nuvio sessions (ADR 0005). Calls carry the service secret.
 */
export class RelayUnavailableError extends Error {
  constructor() {
    super('Unseen relay unavailable');
    this.name = 'RelayUnavailableError';
  }
}

/** The relay refused the request itself (400 invalid choice, 404 Stremio not linked there). */
export class RelayRejectedError extends Error {
  constructor(readonly status: number) {
    super(`Unseen relay refused the request (${status})`);
    this.name = 'RelayRejectedError';
  }
}

async function callRelay<T>(path: string, body?: unknown, method: 'GET' | 'POST' = 'POST'): Promise<T> {
  const { url, serviceSecret } = relayConfig;
  if (!url || !serviceSecret) throw new RelayUnavailableError();

  let response: Response;
  try {
    response = await fetch(`${url}${path}`, {
      method,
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
  if (response.status === 400 || response.status === 404) throw new RelayRejectedError(response.status);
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

export interface NuvioPairing {
  code: string;
  link: string;
  deviceCode: string;
  nonce: string;
  pollIntervalMs: number;
}

export function startNuvioPairing(): Promise<NuvioPairing> {
  return callRelay<NuvioPairing>('/nuvio/link-codes');
}

export type NuvioLinkStatus = { status: 'pending' } | { status: 'expired' } | { status: 'linked'; nuvioUserId: string };

export function readNuvioLink(deviceCode: string, nonce: string): Promise<NuvioLinkStatus> {
  return callRelay<NuvioLinkStatus>('/nuvio/links', { deviceCode, nonce });
}

/** A catalog of a member's addon, and whether "Hide seen" can be or is ticked on it. */
export interface UnseenCatalog {
  type: string;
  id: string;
  name: string;
  filterable: boolean;
  filtered: boolean;
}

export interface UnseenAddon {
  manifestId: string;
  name: string;
  wrappable: boolean;
  catalogs: UnseenCatalog[];
}

export function listStremioAddons(stremioUserId: string): Promise<{ addons: UnseenAddon[] }> {
  return callRelay(`/stremio/${encodeURIComponent(stremioUserId)}/addons`, undefined, 'GET');
}

export interface HideSeenChoices {
  addons: Array<{ manifestId: string; catalogs: Array<[type: string, id: string]> }>;
}

export function applyHideSeen(stremioUserId: string, choices: HideSeenChoices): Promise<{ status: 'applied' }> {
  return callRelay(`/stremio/${encodeURIComponent(stremioUserId)}/apply`, choices);
}
