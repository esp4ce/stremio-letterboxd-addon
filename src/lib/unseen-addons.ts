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
}

/** One of the member's Stremio addons, in their Stremio order. */
export interface UnseenAddon {
  manifestId: string;
  name: string;
  /** Whether Unseen serves its catalogs: Hide seen, names and hidden rows. */
  wrappable: boolean;
  /** False for an addon Stremio protects (Cinemeta). */
  removable: boolean;
  catalogs: UnseenCatalog[];
}

/** Hide seen and the Arrangement, applied in one write after a backup. */
export interface ApplyChoices {
  addons: Array<{
    manifestId: string;
    catalogs: Array<[type: string, id: string]>;
    names: Array<[type: string, id: string, name: string]>;
    hidden: Array<[type: string, id: string]>;
  }>;
  /** Every addon kept, by manifest id, in the order wanted. */
  order: string[];
  removed: string[];
}

async function send(token: string, method: "GET" | "POST", path: string, body?: unknown): Promise<Response> {
  return fetch(`${BACKEND_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body !== undefined && { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function call<T>(token: string, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const response = await send(token, method, path, body);
  if (!response.ok) throw new Error(`Unseen request failed with status ${response.status}`);
  return (await response.json()) as T;
}

/** The member's Stremio addons, read by the Unseen relay with the key only it holds. */
export async function listUnseenAddons(token: string): Promise<UnseenAddon[]> {
  const { addons } = await call<{ addons: UnseenAddon[] }>(token, "GET", "/unseen/stremio/addons");
  return addons;
}

/**
 * Saves a copy of the member's addon list, then writes their choices: every addon with catalogs
 * served by Unseen, in their order, with their names and hidden rows, without the removed ones.
 */
export async function applyChoices(token: string, choices: ApplyChoices): Promise<void> {
  await call(token, "POST", "/unseen/stremio/apply", choices);
}

export type UndoOutcome = "undone" | "addons-changed" | "nothing-to-undo";

/**
 * Puts back the addon list saved before Unseen's last write. Refused, without any write, when
 * the member changed their addons since (a Restore still works then) or nothing is left to undo.
 */
export async function undoLastWrite(token: string): Promise<UndoOutcome> {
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
  before: "apply" | "restore" | "auto-sync";
  addonCount: number;
}

export async function listAddonBackups(token: string): Promise<AddonBackup[]> {
  const { backups } = await call<{ backups: AddonBackup[] }>(token, "GET", "/unseen/stremio/backups");
  return backups;
}

/** Restore: every addon Unseen wrapped points at its origin again, in place, after a backup. */
export async function restoreAddons(token: string): Promise<"restored" | "nothing-to-restore"> {
  const { status } = await call<{ status: "restored" | "nothing-to-restore" }>(token, "POST", "/unseen/stremio/restore");
  return status;
}
