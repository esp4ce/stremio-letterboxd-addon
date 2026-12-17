const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:3001";

/** A catalog of a member's addon: its name, Hide seen, and whether its row is hidden from the home screen. */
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
  /** Where the member's first choice of it falls among the catalogs they filter (1 = first); null when not filtered on the relay. */
  chosenRank: number | null;
}

/** One of the member's Stremio addons, in their Stremio order, named by an opaque key (never its install URL). */
export interface UnseenAddon {
  key: string;
  /** Not an identifier: two installs of one addon share it. */
  manifestId: string;
  name: string;
  /** Whether Unseen serves its catalogs: Hide seen, names and hidden rows. */
  wrappable: boolean;
  /** False for an addon Stremio protects (Cinemeta). */
  removable: boolean;
  /** Whether its filtered catalogs count toward the free allowance: every addon's but Stremboxd's. */
  countsTowardAllowance: boolean;
  catalogs: UnseenCatalog[];
}

/** The member's addons, with their supporter access as the relay knows it (null: unknown) and the free allowance. */
export interface UnseenAddons {
  addons: UnseenAddon[];
  supporter: boolean | null;
  /** Catalogs of other addons than Stremboxd a free member may filter. */
  freeCatalogs: number;
}

/** Hide seen and the Arrangement, applied in one write after a backup. */
export interface ApplyChoices {
  addons: Array<{
    key: string;
    catalogs: Array<[type: string, id: string]>;
    names: Array<[type: string, id: string, name: string]>;
    hidden: Array<[type: string, id: string]>;
  }>;
  /** Every addon kept, by key, in the order wanted. */
  order: string[];
  /** The addons taken out, by key. */
  removed: string[];
}

/**
 * The member's session: the Unseen session cookie, always sent, or a token the page still holds in
 * memory (null once it relies on the cookie alone).
 */
export type UnseenToken = string | null;

/** A request to the backend with the Unseen session; shared by the Nuvio side (unseen-nuvio.ts). */
export async function send(token: UnseenToken, method: "GET" | "POST", path: string, body?: unknown): Promise<Response> {
  return fetch(`${BACKEND_URL}${path}`, {
    method,
    credentials: "include",
    headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body !== undefined && { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** A refused Unseen request, with the backend's code when it gave one (e.g. FREE_ALLOWANCE_EXCEEDED). */
export class UnseenRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
  ) {
    super(`Unseen request failed with status ${status}`);
    this.name = "UnseenRequestError";
  }
}

/** The same, its JSON answer, or an UnseenRequestError with the backend's code. */
export async function call<T>(token: UnseenToken, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const response = await send(token, method, path, body);
  if (!response.ok) {
    const { code } = ((await response.json().catch(() => null)) ?? {}) as { code?: unknown };
    throw new UnseenRequestError(response.status, typeof code === "string" ? code : null);
  }
  return (await response.json()) as T;
}

/** The member's Stremio addons, read by the Unseen relay with the key only it holds, and their free allowance. */
export async function listUnseenAddons(token: UnseenToken): Promise<UnseenAddons> {
  return call<UnseenAddons>(token, "GET", "/unseen/stremio/addons");
}

/**
 * Saves a copy of the member's addon list, then writes their choices: every addon with catalogs
 * served by Unseen, in their order, with their names and hidden rows, without the removed ones.
 */
export async function applyChoices(token: UnseenToken, choices: ApplyChoices): Promise<void> {
  await call(token, "POST", "/unseen/stremio/apply", choices);
}

export type UndoOutcome = "undone" | "addons-changed" | "nothing-to-undo";

/**
 * Puts back the addon list saved before the member's last change. Refused, without any write,
 * when their addons changed since (a Restore still works then) or nothing is left to undo.
 */
export async function undoLastWrite(token: UnseenToken): Promise<UndoOutcome> {
  const response = await send(token, "POST", "/unseen/stremio/undo");
  if (response.status === 409) {
    const { code } = (await response.json()) as { code?: string };
    return code === "ADDONS_CHANGED" ? "addons-changed" : "nothing-to-undo";
  }
  if (!response.ok) throw new Error(`Unseen request failed with status ${response.status}`);
  return "undone";
}

/** A copy of the member's addon list taken before one of Unseen's writes. */
export interface AddonBackup {
  id: number;
  takenAt: string;
  before: "apply" | "restore" | "auto-sync" | "watcher" | "restore-addon";
  addonCount: number;
}

/** The copies of the member's addon list, newest first, and the one Undo would put back. */
export interface AddonBackups {
  backups: AddonBackup[];
  /** The copy taken before the member's last change (never one of Unseen's own writes); null when none is left. */
  undo: AddonBackup | null;
}

export async function listAddonBackups(token: UnseenToken): Promise<AddonBackups> {
  const { backups, undo } = await call<{ backups: AddonBackup[]; undo?: AddonBackup | null }>(token, "GET", "/unseen/stremio/backups");
  return { backups, undo: undo ?? null };
}

/** Restore: every addon Unseen wrapped points at its origin again, in place, after a backup. */
export async function restoreAddons(token: UnseenToken): Promise<"restored" | "nothing-to-restore"> {
  const { status } = await call<{ status: "restored" | "nothing-to-restore" }>(token, "POST", "/unseen/stremio/restore");
  return status;
}

/** The member's Seen Set settings (esp4ce/unseen-core#11). */
export interface SeenSetSettings {
  /** Also hide a film played for 10 minutes or more. */
  hideStartedFilms: boolean;
  /** Hide a series once every aired episode is watched, or once one is. */
  hideSeries: "finished" | "started";
  /**
   * Letterboxd Watch Flags count as seen too (esp4ce/unseen-core#17): a Supporter with Letterboxd
   * linked can turn it on. Left out of a save, it is kept.
   */
  addLetterboxd?: boolean;
}

export async function readSeenSetSettings(token: UnseenToken): Promise<SeenSetSettings> {
  return call<SeenSetSettings>(token, "GET", "/unseen/stremio/seen-set-settings");
}

/** Saved on the relay; the member's catalogs follow from the next one Stremio loads, with no write to their addons. */
export async function saveSeenSetSettings(token: UnseenToken, settings: SeenSetSettings): Promise<SeenSetSettings> {
  return call<SeenSetSettings>(token, "POST", "/unseen/stremio/seen-set-settings", settings);
}

/** Why Unseen changed, or stopped managing, one of the member's addons on its own. */
export type AddonWatchReason = "reinstalled" | "reconfigured" | "new-addon" | "unmanaged";

/** Unseen keeping the member's addons in step (esp4ce/unseen-core#13). */
export interface AddonWatch {
  /** "Filter new addons automatically": a new catalog addon is filtered on its own, within the free allowance. */
  filterNewAddons: boolean;
  /** Addons whose Unseen version the member removed in Stremio: no longer managed, each restorable alone. */
  unmanaged: Array<{ key: string; name: string }>;
  /** What Unseen did on its own, newest first. */
  journal: Array<{ at: string; manifestId: string; name: string; reason: AddonWatchReason }>;
}

export async function readAddonWatch(token: UnseenToken): Promise<AddonWatch> {
  return call<AddonWatch>(token, "GET", "/unseen/stremio/addon-watch");
}

export async function saveAddonWatchSettings(token: UnseenToken, filterNewAddons: boolean): Promise<AddonWatch> {
  return call<AddonWatch>(token, "POST", "/unseen/stremio/addon-watch/settings", { filterNewAddons });
}

/** Puts one addon no longer managed back as it was before Unseen, after a backup; the others stay filtered. */
export async function restoreUnmanagedAddon(token: UnseenToken, key: string): Promise<void> {
  await call(token, "POST", "/unseen/stremio/addon-watch/restore", { key });
}
