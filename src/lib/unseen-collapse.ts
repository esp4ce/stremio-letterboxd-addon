/**
 * Which addons of the Addons tab (Stremio's or Nuvio's) the member folded down to one line, kept in
 * the browser per platform, by the addon's opaque key (never its install URL). An addon with
 * catalogs stays open until the member collapses it; one without catalogs always shows folded,
 * having nothing to open. Every read and write is wrapped: private windows, blocked site data or SSR
 * make storage throw or vanish, and the page must keep working without it.
 */

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type StorageGetter = () => StorageLike | null | undefined;

export type CollapsePlatform = "stremio" | "nuvio";

const localStore: StorageGetter = () => (typeof window === "undefined" ? null : window.localStorage);
const storageKey = (platform: CollapsePlatform) => `unseen.collapsedAddons.${platform}`;

/** The keys of the addons the member collapsed under a platform. */
export function readCollapsedAddons(platform: CollapsePlatform, getStorage = localStore): string[] {
  try {
    const raw = getStorage()?.getItem(storageKey(platform));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

export function saveCollapsedAddons(platform: CollapsePlatform, collapsed: string[], getStorage = localStore): void {
  try {
    const storage = getStorage();
    if (collapsed.length === 0) storage?.removeItem(storageKey(platform));
    else storage?.setItem(storageKey(platform), JSON.stringify(collapsed));
  } catch {
    // Storage unavailable: the page simply forgets, nothing breaks.
  }
}

export function isAddonCollapsed(collapsed: string[], addon: { key: string; catalogCount: number }): boolean {
  return addon.catalogCount === 0 || collapsed.includes(addon.key);
}

/** Folds an addon, or opens it again, forgetting the addons no longer in the list so the choices never pile up. */
export function toggleCollapsedAddon(collapsed: string[], key: string, inView: string[]): string[] {
  const kept = collapsed.filter((k) => k !== key && inView.includes(k));
  return collapsed.includes(key) ? kept : [...kept, key];
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The line a folded addon shows: its catalogs, how many hide what the member has seen, and how many are paused. */
export function addonSummary(catalogs: Array<{ filtered: boolean; paused: boolean }>): string {
  if (catalogs.length === 0) return "No catalogs";
  const hiding = catalogs.filter((c) => c.filtered && !c.paused).length;
  const paused = catalogs.filter((c) => c.filtered && c.paused).length;
  return [count(catalogs.length, "catalog"), hiding > 0 && `${hiding} hiding seen`, paused > 0 && `${paused} paused`].filter(Boolean).join(" · ");
}
