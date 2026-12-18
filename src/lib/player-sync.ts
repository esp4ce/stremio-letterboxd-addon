import type { UnseenSession } from "./unseen-session";

/**
 * How a member's players get Stremboxd's changes, as the Accounts tab and the summary show it.
 * Players are linked only from the Stremboxd Account: Stremio's Auto-Sync goes through the Unseen
 * relay (ADR 0005), and Nuvio reloads every addon from its own URL, so it needs no sync at all.
 * Keys linked in this browser before the account keep working, and can only be unlinked.
 */

export type Player = "stremio" | "nuvio";
export type PerPlayer = Record<Player, boolean>;

/** Which players the Stremboxd Account holds; none while it is not known. */
export function linkedOnAccount(session: Pick<UnseenSession, "identities"> | null): PerPlayer {
  const has = (player: Player) => session?.identities.some((identity) => identity.provider === player) ?? false;
  return { stremio: has("stremio"), nuvio: has("nuvio") };
}

/** The keys still kept in this browser, Stremio first: each gets a row, to be unlinked. */
export function keysKeptInBrowser(inBrowser: PerPlayer): Player[] {
  return (["stremio", "nuvio"] as const).filter((player) => inBrowser[player]);
}

/** The summary's Player sync line. */
export function playerSyncSummary({
  isPublic,
  onAccount,
  inBrowser,
}: {
  isPublic: boolean;
  onAccount: PerPlayer;
  inBrowser: PerPlayer;
}): "Reinstall" | "Automatic" | "Not linked" {
  if (isPublic) return "Reinstall";
  const linked = onAccount.stremio || onAccount.nuvio || inBrowser.stremio || inBrowser.nuvio;
  return linked ? "Automatic" : "Not linked";
}
