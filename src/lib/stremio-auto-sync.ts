import { authHeaders } from "./session-token";
import { syncAddon, type SyncResult } from "./stremio-sync";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:3001";

/**
 * - `failed`: nothing could be synced, try again later;
 * - `no-account`: no Stremio account linked, on the server or in this browser: nothing to do.
 */
export type StremioAutoSyncResult = SyncResult | "failed" | "no-account";

export interface StremioAutoSync {
  outcome: StremioAutoSyncResult;
  /** Stremio profiles the server could not update, by name. */
  leftBehind: string[];
  /** The member's other Stremio profiles could not be looked at this time. */
  unchecked: boolean;
}

/** The server's Auto-Sync answer, or null when the browser should sync as before. */
async function syncThroughServer(manifestUrl: string): Promise<StremioAutoSync | null> {
  let response: Response;
  try {
    response = await fetch(`${BACKEND_URL}/unseen/stremio/auto-sync`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ manifestUrl }),
    });
  } catch {
    return null;
  }
  // 503: Stremio is linked server-side but Unseen is unavailable. Writing from the browser could
  // drop Unseen's wrap, so nothing is written.
  if (response.status === 503) return { outcome: "failed", leftBehind: [], unchecked: false };
  if (!response.ok) return null;
  const body = (await response.json().catch(() => null)) as { status?: unknown; leftBehind?: unknown; unchecked?: unknown } | null;
  if (body?.status !== "synced" && body?.status !== "not-installed") return null;
  const leftBehind = Array.isArray(body.leftBehind) ? body.leftBehind.filter((name): name is string => typeof name === "string") : [];
  return { outcome: body.status, leftBehind, unchecked: body.unchecked === true };
}

/**
 * Auto-Sync of Stremboxd to Stremio after saved preferences (ADR 0005). A member whose Stremio is
 * linked server-side is synced by the Unseen relay, on every Stremio profile that holds Stremboxd,
 * and Stremboxd's wrap is kept; anyone else is synced from this browser, as before, with the key
 * it holds.
 */
export async function autoSyncStremio(manifestUrl: string, authKey: string | null): Promise<StremioAutoSync> {
  const server = await syncThroughServer(manifestUrl);
  if (server) return server;
  if (!authKey) return { outcome: "no-account", leftBehind: [], unchecked: false };
  try {
    return { outcome: await syncAddon(authKey, manifestUrl), leftBehind: [], unchecked: false };
  } catch {
    return { outcome: "failed", leftBehind: [], unchecked: false };
  }
}
