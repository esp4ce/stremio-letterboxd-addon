import { call, send, type UnseenToken } from "./unseen-addons";
import { addsPastAllowance, type Allowance } from "./unseen-allowance";

/** A catalog of a Nuvio addon: Hide seen, and, for a home row, its name and whether it is hidden from the home screen. */
export interface NuvioCatalog {
  type: string;
  id: string;
  /** The member's name for it, or its own. */
  name: string;
  defaultName: string;
  /** A home row: one Nuvio shows on the home screen, which Unseen can rename and hide. */
  arrangeable: boolean;
  hidden: boolean;
  /** Hide seen can be turned on for it. */
  filterable: boolean;
  /** Hide seen is on. */
  filtered: boolean;
  /** Filtered past a former Supporter's allowance: it shows everything until supporter access is back. */
  paused: boolean;
  /** Where the member's first choice of it falls among the catalogs they filter (1 = first); null when not filtered yet. */
  chosenRank: number | null;
}

/** One of the member's Nuvio addons, in their Nuvio order, named by an opaque key (never its install URL). */
export interface NuvioAddon {
  key: string;
  /** Null when its manifest could not be read now. */
  manifestId: string | null;
  /** The member's name for it, or its own. */
  name: string;
  defaultName: string;
  enabled: boolean;
  /**
   * How Hide seen filters it on Nuvio; null when it cannot. `split`: an addon that also plays or
   * describes titles is filtered through a catalogs-only copy, and Discover may still show its own catalogs.
   */
  hideSeen: "in-place" | "split" | "single-entry" | null;
  /** Why it cannot be filtered on Nuvio. */
  limit: "no-catalogs" | "out-of-reach" | "unreadable" | null;
  /** Whether its filtered catalogs count toward the free allowance: every addon's but Stremboxd's. */
  countsTowardAllowance: boolean;
  catalogs: NuvioCatalog[];
}

/** The member's Nuvio addons, with their supporter access as known (null: unknown) and the free allowance. */
export interface NuvioAddons {
  addons: NuvioAddon[];
  supporter: boolean | null;
  freeCatalogs: number;
}

/** Hide seen and the Arrangement under Nuvio, as Apply sends them. */
export interface NuvioApplyRequest {
  addons: Array<{
    key: string;
    name: string;
    names: Array<[type: string, id: string, name: string]>;
    hidden: Array<[type: string, id: string]>;
    catalogs: Array<[type: string, id: string]>;
  }>;
  order: string[];
  removed: string[];
}

/**
 * Hide seen and the Arrangement under Nuvio as /unseen/setup edits them before Apply: the member's
 * addons in the order they want, without the ones they removed, each with its name, its home rows'
 * names and visibility, and the catalogs that hide what they have seen. Pure: every change returns
 * a new state.
 */
export interface NuvioArrangementState {
  addons: NuvioAddon[];
  removed: string[];
}

export function nuvioArrangementOf(addons: NuvioAddon[]): NuvioArrangementState {
  return { addons, removed: [] };
}

export function moveNuvioAddon(state: NuvioArrangementState, from: number, to: number): NuvioArrangementState {
  const addons = [...state.addons];
  const [moved] = addons.splice(from, 1);
  if (!moved) return state;
  addons.splice(to, 0, moved);
  return { ...state, addons };
}

export function removeNuvioAddon(state: NuvioArrangementState, key: string): NuvioArrangementState {
  if (!state.addons.some((a) => a.key === key)) return state;
  return { addons: state.addons.filter((a) => a.key !== key), removed: [...state.removed, key] };
}

/** The longest name the relay takes. */
export const MAX_NUVIO_NAME = 80;

/** Markup and control characters dropped; null when nothing is left. */
const cleaned = (name: string) => name.replace(/[<>\u0000-\u001f\u007f]/g, "").trim().slice(0, MAX_NUVIO_NAME).trim() || null;

/** A blank name puts the addon's own name back. An addon whose manifest could not be read keeps its name. */
export function renameNuvioAddon(state: NuvioArrangementState, key: string, name: string): NuvioArrangementState {
  return {
    ...state,
    addons: state.addons.map((a) => (a.key !== key || a.manifestId === null ? a : { ...a, name: cleaned(name) ?? a.defaultName })),
  };
}

function updateCatalog(
  state: NuvioArrangementState,
  key: string,
  type: string,
  id: string,
  update: (c: NuvioCatalog) => NuvioCatalog,
  allowed: (c: NuvioCatalog) => boolean = (c) => c.arrangeable,
): NuvioArrangementState {
  return {
    ...state,
    addons: state.addons.map((a) =>
      a.key !== key ? a : { ...a, catalogs: a.catalogs.map((c) => (c.type === type && c.id === id && allowed(c) ? update(c) : c)) },
    ),
  };
}

/** A blank name puts the row's own name back. */
export function renameNuvioCatalog(state: NuvioArrangementState, key: string, type: string, id: string, name: string): NuvioArrangementState {
  return updateCatalog(state, key, type, id, (c) => ({ ...c, name: cleaned(name) ?? c.defaultName }));
}

export function toggleNuvioHidden(state: NuvioArrangementState, key: string, type: string, id: string): NuvioArrangementState {
  return updateCatalog(state, key, type, id, (c) => ({ ...c, hidden: !c.hidden }));
}

export function toggleNuvioFiltered(state: NuvioArrangementState, key: string, type: string, id: string): NuvioArrangementState {
  return updateCatalog(state, key, type, id, (c) => ({ ...c, filtered: !c.filtered }), (c) => c.filterable);
}

/**
 * Turns Hide seen on or off for one catalog, as under Stremio: turning it on past the free
 * allowance leaves it off, and `blocked` tells the page to say so.
 */
export function nuvioFilterChoice(
  state: NuvioArrangementState,
  allowance: Allowance,
  key: string,
  type: string,
  id: string,
): { state: NuvioArrangementState; blocked: boolean } {
  const next = toggleNuvioFiltered(state, key, type, id);
  const turnedOn = next.addons.find((a) => a.key === key)?.catalogs.find((c) => c.type === type && c.id === id)?.filtered === true;
  if (turnedOn && addsPastAllowance(next, allowance)) return { state, blocked: true };
  return { state: next, blocked: false };
}

/** What Apply sends: the whole Arrangement, so the relay can tell what changed. */
export function nuvioApplyRequestOf(state: NuvioArrangementState): NuvioApplyRequest {
  return {
    addons: state.addons
      .filter((a) => a.manifestId !== null)
      .map((a) => ({
        key: a.key,
        name: a.name,
        names: a.catalogs.filter((c) => c.arrangeable && c.name !== c.defaultName).map((c): [string, string, string] => [c.type, c.id, c.name]),
        hidden: a.catalogs.filter((c) => c.arrangeable && c.hidden).map((c): [string, string] => [c.type, c.id]),
        catalogs: a.catalogs.filter((c) => c.filtered).map((c): [string, string] => [c.type, c.id]),
      })),
    order: state.addons.map((a) => a.key),
    removed: state.removed,
  };
}

/** What Hide seen can do with an addon on Nuvio, in the member's words. */
export function hideSeenOnNuvio(addon: NuvioAddon): string {
  if (addon.hideSeen === "split") {
    return "This addon also plays or describes titles, so it stays as it is and Unseen adds a copy of its catalogs right after it, which hides what you have seen. Its own rows leave your home screen, but Nuvio's Discover may still show its catalogs, unfiltered.";
  }
  switch (addon.limit) {
    case "no-catalogs":
      return "This addon has no catalog: nothing to filter.";
    case "out-of-reach":
      return "This addon runs on this device or a private address: Unseen can't reach it to filter it.";
    case "unreadable":
      return "This addon could not be read right now: Unseen can't tell what it shows.";
    default:
      return "Unseen can hide what you have seen in its catalogs, on your home screen and in Discover.";
  }
}

export async function listNuvioAddons(token: UnseenToken): Promise<NuvioAddons> {
  return call<NuvioAddons>(token, "GET", "/unseen/nuvio/addons");
}

/** Saves a copy of the member's Nuvio addons and home rows, then writes their choices. */
export async function applyNuvioArrangement(token: UnseenToken, request: NuvioApplyRequest): Promise<void> {
  await call(token, "POST", "/unseen/nuvio/apply", request);
}

/** A copy of the member's Nuvio addons and home rows taken before one of Unseen's writes. */
export interface NuvioBackup {
  id: number;
  takenAt: string;
  before: "apply" | "restore" | "watcher";
  addonCount: number;
}

/** The copies of the member's Nuvio addons and home rows, newest first, and the one Undo would put back (null when none is left). */
export async function listNuvioBackups(token: UnseenToken): Promise<{ backups: NuvioBackup[]; undo: NuvioBackup | null }> {
  const { backups, undo } = await call<{ backups: NuvioBackup[]; undo?: NuvioBackup | null }>(token, "GET", "/unseen/nuvio/backups");
  return { backups, undo: undo ?? null };
}

/** Puts back what was saved before the member's last change; refused, without any write, once it changed since. */
export async function undoNuvioWrite(token: UnseenToken): Promise<"undone" | "addons-changed" | "nothing-to-undo"> {
  const response = await send(token, "POST", "/unseen/nuvio/undo");
  if (response.status === 409) {
    const { code } = (await response.json()) as { code?: string };
    return code === "ADDONS_CHANGED" ? "addons-changed" : "nothing-to-undo";
  }
  if (!response.ok) throw new Error(`Unseen request failed with status ${response.status}`);
  return "undone";
}

/** Restore: every addon back on its own address, copies gone, and the names and rows Unseen set taken back, after a backup. */
export async function restoreNuvio(token: UnseenToken): Promise<"restored" | "nothing-to-restore"> {
  const { status } = await call<{ status: "restored" | "nothing-to-restore" }>(token, "POST", "/unseen/nuvio/restore");
  return status;
}

/** True when Apply has something to write under Nuvio: the draft asks for other than the addons as read. */
export function nuvioArrangementChanged(read: NuvioArrangementState, draft: NuvioArrangementState): boolean {
  return JSON.stringify(nuvioApplyRequestOf(read)) !== JSON.stringify(nuvioApplyRequestOf(draft));
}
