import type { UnseenSession } from "./unseen-session";
import type { ArrangementState } from "./unseen-arrangement";
import type { NuvioArrangementState } from "./unseen-nuvio";
import { catalogsUsed, pausedCatalogs, type Allowance } from "./unseen-allowance";

/** A platform Unseen arranges, once linked to the member's account. */
export type UnseenPlatform = "stremio" | "nuvio";

/** The tabs of Unseen's /configure, as Stremboxd's /configure has its own. */
export type UnseenTab = "addons" | "settings" | "accounts" | "backups";

/** The platforms linked to the member's account, Stremio first. */
export function linkedPlatforms(session: UnseenSession | null): UnseenPlatform[] {
  const linked = new Set(session?.identities.map((identity) => identity.provider));
  return (["stremio", "nuvio"] as const).filter((platform) => linked.has(platform));
}

/**
 * The tabs a member gets, given the platforms they linked: their addons (Arrangement and Hide
 * seen), the Seen Set settings, their accounts and their backups. The Seen Set settings are kept
 * with Stremio on the relay, so a member on Nuvio only has none to change.
 */
export function unseenTabsOf(platforms: UnseenPlatform[]): Array<{ id: UnseenTab; label: string }> {
  return [
    { id: "addons" as const, label: "Addons" },
    ...(platforms.includes("stremio") ? [{ id: "settings" as const, label: "Settings" }] : []),
    { id: "accounts" as const, label: "Accounts" },
    { id: "backups" as const, label: "Backups" },
  ];
}

/** The tab asked for while the member has it, else the first one. */
export function tabOrFirst(requested: UnseenTab, tabs: Array<{ id: UnseenTab }>): UnseenTab {
  return tabs.some((tab) => tab.id === requested) ? requested : (tabs[0]?.id ?? "addons");
}

/** The platform the member picked while it is linked, else the first linked; null when none is. */
export function platformOrFirst(requested: UnseenPlatform | null, platforms: UnseenPlatform[]): UnseenPlatform | null {
  return requested && platforms.includes(requested) ? requested : (platforms[0] ?? null);
}

/** What the side panel says of a member's addons (Stremio or Nuvio), as Apply would write them. */
export interface AddonsSummary {
  /** The free allowance in use; null for a Supporter. */
  allowance: { used: number; free: number } | null;
  /** Catalogs that hide what the member has seen, Stremboxd's included. */
  filtered: number;
  /** Catalogs past a former Supporter's allowance: served unfiltered for now. */
  paused: number;
  /** Rows hidden from the home screen. */
  hidden: number;
  /** The addons' names, in the order Apply writes them. */
  order: string[];
}

export function stremioSummaryOf(state: ArrangementState, allowance: Allowance): AddonsSummary {
  const catalogs = state.addons.flatMap((addon) => addon.catalogs);
  return {
    allowance: allowance.counted ? { used: catalogsUsed(state), free: allowance.free } : null,
    filtered: catalogs.filter((c) => c.filtered).length,
    paused: pausedCatalogs(state).length,
    hidden: catalogs.filter((c) => c.hidden).length,
    order: state.addons.map((addon) => addon.name),
  };
}

/** What the side panel says of a member's Nuvio addons, as Apply would write them: as under Stremio. */
export function nuvioSummaryOf(state: NuvioArrangementState, allowance: Allowance): AddonsSummary {
  const catalogs = state.addons.flatMap((addon) => addon.catalogs);
  return {
    allowance: allowance.counted ? { used: catalogsUsed(state), free: allowance.free } : null,
    filtered: catalogs.filter((c) => c.filtered).length,
    paused: pausedCatalogs(state).length,
    hidden: catalogs.filter((c) => c.arrangeable && c.hidden).length,
    order: state.addons.map((addon) => addon.name),
  };
}

/** A catalog as a screen reader names it: its name and its type, since two catalogs often share a name. */
export const catalogLabel = (catalog: { name: string; type: string }) => `${catalog.name} (${catalog.type})`;

const PLATFORM_NAMES = { letterboxd: "Letterboxd", stremio: "Stremio", nuvio: "Nuvio" } as const;

/** Who the header says is signed in: the Letterboxd username when known, else the platforms linked. */
export function accountLabelOf(session: UnseenSession): string {
  const letterboxd = session.identities.find((identity) => identity.provider === "letterboxd");
  if (letterboxd?.provider === "letterboxd" && letterboxd.username) return `@${letterboxd.username}`;
  const platforms = linkedPlatforms(session);
  return platforms.length > 0 ? platforms.map((platform) => PLATFORM_NAMES[platform]).join(" · ") : PLATFORM_NAMES.letterboxd;
}

/** A figure and its noun, singular for one: "1 catalog", "3 rows". */
export const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
