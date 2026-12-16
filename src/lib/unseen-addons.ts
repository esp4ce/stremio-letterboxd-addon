const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:3001";

/** A catalog of a member's addon, and whether "Hide seen" can be or is ticked on it. */
export interface UnseenCatalog {
  type: string;
  id: string;
  name: string;
  filterable: boolean;
  filtered: boolean;
}

/** One of the member's Stremio addons, in their Stremio order. */
export interface UnseenAddon {
  manifestId: string;
  name: string;
  wrappable: boolean;
  catalogs: UnseenCatalog[];
}

export interface HideSeenChoice {
  manifestId: string;
  catalogs: Array<[type: string, id: string]>;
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

/** Saves a copy of the member's addon list, then wraps the addons whose catalogs they ticked. */
export async function applyHideSeen(token: string, choices: HideSeenChoice[]): Promise<void> {
  await call(token, "POST", "/unseen/stremio/apply", { addons: choices });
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
