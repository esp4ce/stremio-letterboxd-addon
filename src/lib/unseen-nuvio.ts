import { call, send, type UnseenToken } from "./unseen-addons";

/** A home row of a Nuvio addon: renamed and hidden from the home screen when arrangeable. */
export interface NuvioCatalog {
  type: string;
  id: string;
  /** The member's name for it, or its own. */
  name: string;
  defaultName: string;
  /** A home row: one Nuvio shows on the home screen, which Unseen can rename and hide. */
  arrangeable: boolean;
  hidden: boolean;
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
  /** How Hide seen would filter it on Nuvio; null when it cannot. */
  hideSeen: "in-place" | "split" | "single-entry" | null;
  /** Why it cannot be filtered on Nuvio, or the limit it has there. */
  limit: "home-only" | "no-catalogs" | "out-of-reach" | "unreadable" | null;
  catalogs: NuvioCatalog[];
}

/** The Arrangement under Nuvio, as Apply sends it. */
export interface NuvioApplyRequest {
  addons: Array<{ key: string; name: string; names: Array<[type: string, id: string, name: string]>; hidden: Array<[type: string, id: string]> }>;
  order: string[];
  removed: string[];
}

/**
 * The Arrangement under Nuvio as /unseen/setup edits it before Apply: the member's addons in the
 * order they want, without the ones they removed, each with its name and its home rows' names and
 * visibility. Pure: every change returns a new state.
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

function updateCatalog(state: NuvioArrangementState, key: string, type: string, id: string, update: (c: NuvioCatalog) => NuvioCatalog): NuvioArrangementState {
  return {
    ...state,
    addons: state.addons.map((a) =>
      a.key !== key ? a : { ...a, catalogs: a.catalogs.map((c) => (c.type === type && c.id === id && c.arrangeable ? update(c) : c)) },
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
      })),
    order: state.addons.map((a) => a.key),
    removed: state.removed,
  };
}

/** What Hide seen can do with an addon on Nuvio, in the member's words. */
export function hideSeenOnNuvio(addon: NuvioAddon): string {
  switch (addon.limit) {
    case "home-only":
      return "Unseen can hide what you have seen on your home screen. This addon also plays or describes titles, so Discover keeps showing its own catalogs, unfiltered.";
    case "no-catalogs":
      return "This addon has no catalog: nothing to filter.";
    case "out-of-reach":
      return "This addon runs on this device or a private address: Unseen can't reach it to filter it.";
    case "unreadable":
      return "This addon could not be read right now: Unseen can't tell what it shows.";
    default:
      return "Unseen can hide what you have seen in its catalogs.";
  }
}

export async function listNuvioAddons(token: UnseenToken): Promise<NuvioAddon[]> {
  const { addons } = await call<{ addons: NuvioAddon[] }>(token, "GET", "/unseen/nuvio/addons");
  return addons;
}

/** Saves a copy of the member's Nuvio addons and home rows, then writes their Arrangement. */
export async function applyNuvioArrangement(token: UnseenToken, request: NuvioApplyRequest): Promise<void> {
  await call(token, "POST", "/unseen/nuvio/apply", request);
}

/** A copy of the member's Nuvio addons and home rows taken before one of Unseen's writes. */
export interface NuvioBackup {
  id: number;
  takenAt: string;
  before: "apply" | "restore";
  addonCount: number;
}

export async function listNuvioBackups(token: UnseenToken): Promise<NuvioBackup[]> {
  const { backups } = await call<{ backups: NuvioBackup[] }>(token, "GET", "/unseen/nuvio/backups");
  return backups;
}

/** Puts back what was saved before Unseen's last write; refused, without any write, once the member changed it since. */
export async function undoNuvioWrite(token: UnseenToken): Promise<"undone" | "addons-changed" | "nothing-to-undo"> {
  const response = await send(token, "POST", "/unseen/nuvio/undo");
  if (response.status === 409) {
    const { code } = (await response.json()) as { code?: string };
    return code === "ADDONS_CHANGED" ? "addons-changed" : "nothing-to-undo";
  }
  if (!response.ok) throw new Error(`Unseen request failed with status ${response.status}`);
  return "undone";
}

/** Restore: takes back the names and hidden rows Unseen set in the member's Nuvio, after a backup. */
export async function restoreNuvio(token: UnseenToken): Promise<"restored" | "nothing-to-restore"> {
  const { status } = await call<{ status: "restored" | "nothing-to-restore" }>(token, "POST", "/unseen/nuvio/restore");
  return status;
}

/** True when Apply has something to write under Nuvio: the draft asks for other than the addons as read. */
export function nuvioArrangementChanged(read: NuvioArrangementState, draft: NuvioArrangementState): boolean {
  return JSON.stringify(nuvioApplyRequestOf(read)) !== JSON.stringify(nuvioApplyRequestOf(draft));
}
