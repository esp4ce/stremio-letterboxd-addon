import { authHeaders } from "./session-token";
import { syncAddon, type SyncResult } from "./stremio-sync";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:3001";

/**
 * - `failed`: nothing could be synced, try again later;
 * - `no-account`: no Stremio account linked, on the server or in this browser: nothing to do.
 */
export type StremioAutoSyncResult = SyncResult | "failed" | "no-account";

/** The server's Auto-Sync answer, or null when the browser should sync as before. */
async function syncThroughServer(manifestUrl: string): Promise<"synced" | "not-installed" | "failed" | null> {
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
  if (response.status === 503) return "failed";
  if (!response.ok) return null;
  const body = (await response.json().catch(() => null)) as { status?: unknown } | null;
  return body?.status === "synced" || body?.status === "not-installed" ? body.status : null;
}

/**
 * Auto-Sync of Stremboxd to Stremio after saved preferences (ADR 0005). A member whose Stremio is
 * linked server-side is synced by the Unseen relay, which keeps Stremboxd's wrap; anyone else is
 * synced from this browser, as before, with the key it holds.
 */
export async function autoSyncStremio(manifestUrl: string, authKey: string | null): Promise<StremioAutoSyncResult> {
  const server = await syncThroughServer(manifestUrl);
  if (server) return server;
  if (!authKey) return "no-account";
  try {
    return await syncAddon(authKey, manifestUrl);
  } catch {
    return "failed";
  }
}
