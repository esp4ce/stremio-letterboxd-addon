import { toggleFiltered, type ArrangementState } from "./unseen-arrangement";
import type { UnseenAddons } from "./unseen-addons";

/**
 * The free allowance as /unseen/setup shows it: a free member filters every Stremboxd catalog plus
 * a few catalogs of other addons (3), a Supporter filters everything. The page follows the relay's
 * own rule, which has the last word on Apply: catalogs already filtered may stay, but nothing is
 * added past the allowance. Pure.
 */
export interface Allowance {
  /** Catalogs of other addons a free member may filter. */
  free: number;
  /** Whether the allowance applies: false only for a known Supporter. */
  counted: boolean;
}

export function allowanceOf(view: Pick<UnseenAddons, "supporter" | "freeCatalogs">): Allowance {
  return { free: view.freeCatalogs, counted: view.supporter !== true };
}

const CINEMETA = "com.linvo.cinemeta";
/** Cinemeta's popular films and series, preselected on a first visit. */
const FIRST_CHOICES: Array<[type: string, id: string]> = [
  ["movie", "top"],
  ["series", "top"],
];
const FIRST_CHOICE_COUNT = 3;

/** What the allowance reads of a draft, Stremio's or Nuvio's: each addon's filtered catalogs. */
export interface AllowanceState {
  addons: Array<{
    name: string;
    countsTowardAllowance: boolean;
    catalogs: Array<{ name: string; filtered: boolean; paused: boolean; chosenRank: number | null }>;
  }>;
}

/** Every catalog filtered outside Stremboxd, with whether the relay already filters it. */
function counted(state: AllowanceState): AllowanceState["addons"][number]["catalogs"] {
  return state.addons.filter((a) => a.countsTowardAllowance).flatMap((a) => a.catalogs.filter((c) => c.filtered));
}

/** The catalogs filtered now that count toward the allowance (every addon's but Stremboxd's). */
export function catalogsUsed(state: AllowanceState): number {
  return counted(state).length;
}

/** Whether the state adds a catalog past the allowance, as the relay would refuse it. */
export function addsPastAllowance(state: AllowanceState, allowance: Allowance): boolean {
  if (!allowance.counted) return false;
  const filtered = counted(state);
  // A catalog with a rank of choice is one the relay filters already: keeping it adds nothing.
  const added = filtered.filter((c) => c.chosenRank === null).length;
  return added > 0 && filtered.length > allowance.free;
}

/**
 * Turns Hide seen on or off for one catalog of the addon of that key. Turning it on past the
 * allowance leaves it off: `blocked` tells the page to show the offer.
 */
export function filterChoice(
  state: ArrangementState,
  allowance: Allowance,
  key: string,
  type: string,
  id: string,
): { state: ArrangementState; blocked: boolean } {
  const next = toggleFiltered(state, key, type, id);
  const turnedOn = next.addons.find((a) => a.key === key)?.catalogs.find((c) => c.type === type && c.id === id)?.filtered === true;
  if (turnedOn && addsPastAllowance(next, allowance)) return { state, blocked: true };
  return { state: next, blocked: false };
}

/**
 * A member who filters nothing yet starts with Cinemeta's popular films and series, then the next
 * filterable catalogs in their list's order, up to 3, never a Stremboxd one. They can change any of it.
 */
export function withFirstChoices(state: ArrangementState): ArrangementState {
  if (state.addons.some((a) => a.catalogs.some((c) => c.filtered))) return state;
  const candidates = state.addons
    .filter((a) => a.wrappable && a.countsTowardAllowance)
    .flatMap((a) => a.catalogs.filter((c) => c.filterable).map((c) => ({ key: a.key, manifestId: a.manifestId, type: c.type, id: c.id })));
  // Cinemeta is known by its manifest id; each catalog is ticked by its addon's key.
  const isFirst = (c: { manifestId: string; type: string; id: string }) =>
    c.manifestId === CINEMETA && FIRST_CHOICES.some(([type, id]) => type === c.type && id === c.id);
  const chosen = [
    ...FIRST_CHOICES.flatMap(([type, id]) => candidates.filter((c) => c.manifestId === CINEMETA && c.type === type && c.id === id)),
    ...candidates.filter((c) => !isFirst(c)),
  ].slice(0, FIRST_CHOICE_COUNT);
  return chosen.reduce((next, c) => toggleFiltered(next, c.key, c.type, c.id), state);
}

/**
 * The draft the Addons tab starts from: the first choices on the page's first read only. Read
 * again after a write (Apply, Undo, Restore), the addons show as they are, nothing ticked for them.
 */
export function draftOfRead(state: ArrangementState, { firstRead }: { firstRead: boolean }): ArrangementState {
  return firstRead ? withFirstChoices(state) : state;
}

/** The catalogs served unfiltered for now, past a former Supporter's allowance. */
export function pausedCatalogs(state: AllowanceState): Array<{ addon: string; catalog: string }> {
  return state.addons.flatMap((a) => a.catalogs.filter((c) => c.paused && c.filtered).map((c) => ({ addon: a.name, catalog: c.name })));
}
