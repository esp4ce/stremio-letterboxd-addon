import type { UnseenSession } from "./unseen-session";

/**
 * How Auto-Sync reaches a member's players, as the Accounts tab and the summary show it. Stremio
 * linked to the Stremboxd Account syncs through the Unseen relay (ADR 0005), so it needs no key in
 * this browser. Nuvio still syncs only from this browser.
 */

/** Stremio is linked to the Stremboxd Account: Auto-Sync goes through the Unseen relay. */
export function stremioSyncsThroughAccount(session: Pick<UnseenSession, "identities"> | null): boolean {
  return session?.identities.some((identity) => identity.provider === "stremio") ?? false;
}

/**
 * Link your player offers Stremio only while the account cannot sync it, or while a key is still
 * kept in this browser, so it can be unlinked.
 */
export function showStremioPlayerRow({ onAccount, inBrowser }: { onAccount: boolean; inBrowser: boolean }): boolean {
  return !onAccount || inBrowser;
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
