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

/**
 * The relay refused the request itself: 400 invalid choice, 404 Stremio not linked there,
 * 409 a write it will not make now (`reason` says which).
 */
export class RelayRejectedError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string | null = null,
  ) {
    super(`Unseen relay refused the request (${status})`);
    this.name = 'RelayRejectedError';
  }
}

/** How long a call may take before the relay counts as unavailable. */
const CALL_TIMEOUT_MS = 15_000;

async function callRelay<T>(
  path: string,
  body?: unknown,
  method: 'GET' | 'POST' | 'DELETE' = 'POST',
  timeoutMs: number = CALL_TIMEOUT_MS,
): Promise<T> {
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
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new RelayUnavailableError();
  }
  if (response.status === 400 || response.status === 404 || response.status === 409) {
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
    throw new RelayRejectedError(response.status, typeof body?.error === 'string' ? body.error : null);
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

/** A catalog of a member's addon: its names, Hide seen, and whether its row is hidden from the home screen. */
export interface UnseenCatalog {
  type: string;
  id: string;
  /** The member's name for it, or its own. */
  name: string;
  defaultName: string;
  filterable: boolean;
  filtered: boolean;
  hidable: boolean;
  hidden: boolean;
  /** Filtered past a free member's allowance: served unfiltered until supporter access is back. */
  paused: boolean;
  /** Where the member's first choice of it falls among the catalogs they filter (1 = first); null when not filtered. */
  chosenRank: number | null;
  /** Whether it can carry Letterboxd ratings: the relay can serve it. */
  ratable: boolean;
  /** "Ratings" is on: Letterboxd ratings on its posters, for a Supporter. */
  rated: boolean;
}

/** One of the member's Stremio addons, in their Stremio order, named by an opaque key (never its install URL). */
export interface UnseenAddon {
  key: string;
  /** For display only: two installs of one addon share it. */
  manifestId: string;
  name: string;
  wrappable: boolean;
  removable: boolean;
  /** Whether its filtered catalogs count toward the free allowance: every addon's but Stremboxd's. */
  countsTowardAllowance: boolean;
  catalogs: UnseenCatalog[];
}

/** The member's addons, with their supporter access as the relay knows it (null: unknown) and the free allowance. */
export interface UnseenAddons {
  addons: UnseenAddon[];
  supporter: boolean | null;
  freeCatalogs: number;
}

export function listStremioAddons(stremioUserId: string): Promise<UnseenAddons> {
  return callRelay(`/stremio/${encodeURIComponent(stremioUserId)}/addons`, undefined, 'GET');
}

/** Hide seen and the Arrangement: one Apply, one write, saved first. */
export interface ApplyChoices {
  addons: Array<{
    key: string;
    catalogs: Array<[type: string, id: string]>;
    names?: Array<[type: string, id: string, name: string]>;
    hidden?: Array<[type: string, id: string]>;
    /** Catalogs with Letterboxd ratings on their posters. */
    rated?: Array<[type: string, id: string]>;
  }>;
  /** Addons by key. */
  order?: string[];
  removed?: string[];
}

export function applyChoices(stremioUserId: string, choices: ApplyChoices): Promise<{ status: 'applied' }> {
  return callRelay(`/stremio/${encodeURIComponent(stremioUserId)}/apply`, choices);
}

/** A copy of the member's addon list the relay took before a write; nothing from the addons themselves. */
export interface AddonBackup {
  id: number;
  takenAt: string;
  before: 'apply' | 'restore' | 'auto-sync' | 'watcher' | 'restore-addon';
  addonCount: number;
}

/** The member's backups, newest first, and the one Undo would put back: their last change, never one of Unseen's own writes. */
export function listAddonBackups(stremioUserId: string): Promise<{ backups: AddonBackup[]; undo: AddonBackup | null }> {
  return callRelay(`/stremio/${encodeURIComponent(stremioUserId)}/backups`, undefined, 'GET');
}

/** Puts back the list saved before the member's last change; refused once their addons changed since. */
export function undoLastWrite(stremioUserId: string): Promise<{ status: 'undone' }> {
  return callRelay(`/stremio/${encodeURIComponent(stremioUserId)}/undo`);
}

/** Restore: every Wrapped Addon points at its origin again, in place, after a backup. */
export function restoreAddons(stremioUserId: string): Promise<{ status: 'restored' | 'nothing-to-restore' }> {
  return callRelay(`/stremio/${encodeURIComponent(stremioUserId)}/restore`);
}

/** Native Sync per Stremio Profile, as the member chose: the Main Profile, and the others by profile key. */
export interface NativeSyncChoices {
  main?: boolean;
  others?: Record<string, boolean>;
}

/** How the relay's pass over the member's Stremio Profiles went: how many there are, and those it could not correct, by name. */
export interface ProfilesOutcome {
  count: number;
  leftBehind: string[];
  /** Set when the account could not be read though it has several profiles: none of the others was looked at. */
  unchecked?: true;
}

/** A Stremio Profile as the relay lists it: named by an opaque key (never its id), with what Stremio holds for it. */
export interface StremioProfileView {
  key: string;
  name: string;
  main: boolean;
  /** Whether it holds the member's Stremboxd. */
  installed: boolean;
  /** Whether the manifest it holds carries Native Sync; null when it does not hold Stremboxd. */
  nativeSync: boolean | null;
}

/**
 * Auto-Sync through the relay: the Stremboxd addon installed from `manifestUrl` gets its current
 * manifest on every Stremio Profile that holds it, and keeps its single-entry wrap when Unseen
 * holds one. Native Sync stays only where `nativeSync` says (ADR 0007).
 */
export function autoSyncStremboxd(
  stremioUserId: string,
  manifestUrl: string,
  nativeSync?: NativeSyncChoices,
): Promise<{ status: 'synced' | 'not-installed'; profiles?: ProfilesOutcome }> {
  return callRelay(`/stremio/${encodeURIComponent(stremioUserId)}/auto-sync`, { manifestUrl, ...(nativeSync && { nativeSync }) });
}

/** Native Sync turned off on the secondary Stremio Profiles where the member did not turn it on; Stremboxd is not asked for its manifest. */
export function checkStremioProfiles(stremioUserId: string, manifestUrl: string, nativeSync?: NativeSyncChoices): Promise<{ profiles: ProfilesOutcome }> {
  return callRelay(`/stremio/${encodeURIComponent(stremioUserId)}/profiles/check`, { manifestUrl, ...(nativeSync && { nativeSync }) });
}

/** The member's Stremio Profiles, the Main Profile first; none for an account with a single profile. */
export function listStremioProfiles(stremioUserId: string, manifestUrl: string): Promise<{ profiles: StremioProfileView[] }> {
  return callRelay(`/stremio/${encodeURIComponent(stremioUserId)}/profiles`, { manifestUrl });
}

/**
 * The member's Seen Set settings: hide started films too, when a series is hidden, and whether
 * their Letterboxd Watch Flags count (a Supporter with Letterboxd linked; left out of a save, kept).
 */
export interface SeenSetSettings {
  hideStartedFilms: boolean;
  hideSeries: 'finished' | 'started';
  addLetterboxd?: boolean;
}

export function readSeenSetSettings(stremioUserId: string): Promise<SeenSetSettings> {
  return callRelay(`/stremio/${encodeURIComponent(stremioUserId)}/seen-set-settings`, undefined, 'GET');
}

/** Applied at the member's next catalog, with no write to their addons. */
export function saveSeenSetSettings(stremioUserId: string, settings: SeenSetSettings): Promise<SeenSetSettings> {
  return callRelay(`/stremio/${encodeURIComponent(stremioUserId)}/seen-set-settings`, settings);
}

/** Why the relay changed, or stopped managing, one of the member's addons on its own. */
export type AddonWatchReason = 'reinstalled' | 'reconfigured' | 'new-addon' | 'unmanaged';

/** The Addon Watcher as the setup page shows it (esp4ce/unseen-core#13). */
export interface AddonWatch {
  /** "Filter new addons automatically". */
  filterNewAddons: boolean;
  /** Addons whose Wrapped Addon the member removed by hand: no longer managed, each restorable alone. */
  unmanaged: Array<{ key: string; name: string }>;
  /** What the relay did on its own, newest first. */
  journal: Array<{ at: string; manifestId: string; name: string; reason: AddonWatchReason }>;
}

export function readAddonWatch(stremioUserId: string): Promise<AddonWatch> {
  return callRelay(`/stremio/${encodeURIComponent(stremioUserId)}/addon-watch`, undefined, 'GET');
}

export function saveAddonWatchSettings(stremioUserId: string, settings: { filterNewAddons: boolean }): Promise<AddonWatch> {
  return callRelay(`/stremio/${encodeURIComponent(stremioUserId)}/addon-watch/settings`, settings);
}

/** Restore of one addon no longer managed, saved first by the relay; the others stay filtered. */
export function restoreUnmanagedAddon(stremioUserId: string, key: string): Promise<{ status: 'restored' }> {
  return callRelay(`/stremio/${encodeURIComponent(stremioUserId)}/addon-watch/restore`, { key });
}

/**
 * The member leaves Unseen on Stremio (Stremio unlinked, account deleted): the relay restores
 * their addons, then forgets their key, Library Mirror, wraps, backups and settings. When the
 * Restore fails it forgets nothing, and this throws.
 */
export function forgetStremioMember(stremioUserId: string): Promise<{ status: 'forgotten' }> {
  return callRelay(`/stremio/${encodeURIComponent(stremioUserId)}`, undefined, 'DELETE');
}

/** A catalog of a Nuvio addon: Hide seen, and, for a home row, its name and whether it is hidden from the home screen. */
export interface NuvioCatalog {
  type: string;
  id: string;
  name: string;
  defaultName: string;
  arrangeable: boolean;
  hidden: boolean;
  filterable: boolean;
  filtered: boolean;
  /** Filtered past a free member's allowance: served unfiltered until supporter access is back. */
  paused: boolean;
  /** Where the member's first choice of it falls among the catalogs they filter (1 = first); null when not filtered. */
  chosenRank: number | null;
  /** Whether it can carry Letterboxd ratings: the relay can serve it. */
  ratable: boolean;
  /** "Ratings" is on: Letterboxd ratings on its posters, for a Supporter. */
  rated: boolean;
}

/** One of the member's Nuvio addons, in their Nuvio order, named by an opaque key (never its install URL). */
export interface NuvioAddon {
  key: string;
  manifestId: string | null;
  name: string;
  defaultName: string;
  enabled: boolean;
  /** How Hide seen filters it on Nuvio (split: its own catalogs stay unfiltered in Discover); null when it cannot. */
  hideSeen: 'in-place' | 'split' | 'single-entry' | null;
  /** Why it cannot be filtered on Nuvio. */
  limit: 'no-catalogs' | 'out-of-reach' | 'unreadable' | null;
  /** Whether its filtered catalogs count toward the free allowance: every addon's but Stremboxd's. */
  countsTowardAllowance: boolean;
  catalogs: NuvioCatalog[];
}

/** The member's Nuvio addons, with their supporter access as the relay knows it (null: unknown) and the free allowance. */
export interface NuvioAddons {
  addons: NuvioAddon[];
  supporter: boolean | null;
  freeCatalogs: number;
}

export function listNuvioAddons(nuvioUserId: string): Promise<NuvioAddons> {
  return callRelay(`/nuvio/${encodeURIComponent(nuvioUserId)}/addons`, undefined, 'GET');
}

/**
 * Hide seen and the Arrangement under Nuvio: addon order, names and removals, rows' names and
 * hidden rows, and the catalogs that hide seen titles (left out, kept as they are). Saved first by the relay.
 */
export interface NuvioArrangement {
  addons: Array<{
    key: string;
    name?: string;
    names?: Array<[type: string, id: string, name: string]>;
    hidden?: Array<[type: string, id: string]>;
    catalogs?: Array<[type: string, id: string]>;
    /** Catalogs with Letterboxd ratings on their posters (left out, kept as they are). */
    rated?: Array<[type: string, id: string]>;
  }>;
  order?: string[];
  removed?: string[];
}

export function applyNuvioArrangement(nuvioUserId: string, arrangement: NuvioArrangement): Promise<{ status: 'applied' }> {
  return callRelay(`/nuvio/${encodeURIComponent(nuvioUserId)}/apply`, arrangement);
}

/** A copy of the member's Nuvio addons and home rows the relay took before a write. */
export interface NuvioBackup {
  id: number;
  takenAt: string;
  before: 'apply' | 'restore' | 'watcher';
  addonCount: number;
}

/** The member's Nuvio backups, newest first, and the one Undo would put back: their last change, never the Addon Watcher's. */
export function listNuvioBackups(nuvioUserId: string): Promise<{ backups: NuvioBackup[]; undo: NuvioBackup | null }> {
  return callRelay(`/nuvio/${encodeURIComponent(nuvioUserId)}/backups`, undefined, 'GET');
}

/** Puts back the Nuvio addons and home rows saved before the member's last change; refused once they changed since. */
export function undoNuvioWrite(nuvioUserId: string): Promise<{ status: 'undone' }> {
  return callRelay(`/nuvio/${encodeURIComponent(nuvioUserId)}/undo`);
}

/** Restore under Nuvio: every addon back on its origin, copies gone, the names and rows Unseen set taken back, saved first. */
export function restoreNuvio(nuvioUserId: string): Promise<{ status: 'restored' | 'nothing-to-restore' }> {
  return callRelay(`/nuvio/${encodeURIComponent(nuvioUserId)}/restore`);
}

/**
 * The member leaves Unseen on Nuvio: the relay takes back what it changed in their Nuvio, signs its
 * own session out, then forgets their session, Arrangement, wraps and backups. When that Restore
 * fails it forgets nothing, and this throws.
 */
export function forgetNuvioAccount(nuvioUserId: string): Promise<{ status: 'forgotten' }> {
  return callRelay(`/nuvio/${encodeURIComponent(nuvioUserId)}`, undefined, 'DELETE');
}

/** Where the member is linked: the accounts whose Seen Sets add up (ADR 0006 identities). */
export interface SeenSetMember {
  stremioUserId?: string;
  nuvioUserId?: string;
}

/** A catalog request waits on the relay for this long at most: past it, the page goes out unfiltered. */
const SEEN_FILMS_TIMEOUT_MS = 1_000;

/**
 * The films of the member's Seen Set as IMDb ids, the union of their Stremio and Nuvio ones (ADR
 * 0005, amendment of 2026-12-19). The member travels in the body: ids stay out of URLs.
 */
export async function readSeenFilms(member: SeenSetMember): Promise<string[]> {
  const answer = await callRelay<{ films?: unknown }>('/seen-set/films', member, 'POST', SEEN_FILMS_TIMEOUT_MS);
  if (!Array.isArray(answer?.films)) throw new RelayUnavailableError();
  return answer.films.filter((id): id is string => typeof id === 'string');
}
