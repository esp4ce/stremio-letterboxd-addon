import type { UnseenSession } from "./unseen-session";

/**
 * How Auto-Sync reaches a member's players, as the Accounts tab and the summary show it. Stremio
 * linked to the Stremboxd Account syncs through the Unseen relay (ADR 0005), so it needs no key in
 * this browser. Nuvio reloads every addon from its own URL: linking it here only adds Stremboxd
 * to it on save when it is missing.
 */

/** Stremio is linked to the Stremboxd Account: Auto-Sync goes through the Unseen relay. */
export function stremioSyncsThroughAccount(session: Pick<UnseenSession, "identities"> | null): boolean {
  return session?.identities.some((identity) => identity.provider === "stremio") ?? false;
}

/**
 * Link your player no longer links Stremio: the account above does, and its Auto-Sync goes through
 * the Unseen relay. A key still kept in this browser keeps its row, so it can be unlinked.
 */
export function showStremioPlayerRow({ inBrowser }: { inBrowser: boolean }): boolean {
  return inBrowser;
}

/** The summary's Player sync line. */
export function playerSyncSummary({
  isPublic,
  stremioOnAccount,
  stremioInBrowser,
  nuvioInBrowser,
}: {
  isPublic: boolean;
  stremioOnAccount: boolean;
  stremioInBrowser: boolean;
  nuvioInBrowser: boolean;
}): "Reinstall" | "Automatic" | "Not linked" {
  if (isPublic) return "Reinstall";
  return stremioOnAccount || stremioInBrowser || nuvioInBrowser ? "Automatic" : "Not linked";
}
