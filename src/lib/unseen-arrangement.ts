import type { ApplyChoices, UnseenAddon, UnseenCatalog } from "./unseen-addons";

/**
 * The Arrangement as /unseen/setup edits it before Apply: the member's addons in the order they
 * want, without the ones they removed, each catalog with its name, hidden row and Hide seen.
 * Pure: every change returns a new state.
 */
export interface ArrangementState {
  addons: UnseenAddon[];
  removed: string[];
}

export function arrangementOf(addons: UnseenAddon[]): ArrangementState {
  return { addons, removed: [] };
}

export function moveAddon(state: ArrangementState, from: number, to: number): ArrangementState {
  const addons = [...state.addons];
  const [moved] = addons.splice(from, 1);
  if (!moved) return state;
  addons.splice(to, 0, moved);
  return { ...state, addons };
}

/** Takes an addon out of the list, by key; an addon Stremio protects stays. */
export function removeAddon(state: ArrangementState, key: string): ArrangementState {
  const addon = state.addons.find((a) => a.key === key);
  if (!addon?.removable) return state;
  return { addons: state.addons.filter((a) => a !== addon), removed: [...state.removed, key] };
}

/** A catalog's row on the page: unique even when one addon is installed twice. */
export const catalogRowKey = (addon: Pick<UnseenAddon, "key">, catalog: Pick<UnseenCatalog, "type" | "id">) =>
  JSON.stringify([addon.key, catalog.type, catalog.id]);

function updateCatalog(
  state: ArrangementState,
  key: string,
  type: string,
  id: string,
  update: (catalog: UnseenCatalog) => UnseenCatalog,
): ArrangementState {
  return {
    ...state,
    addons: state.addons.map((addon) =>
      addon.key !== key || !addon.wrappable
        ? addon
        : { ...addon, catalogs: addon.catalogs.map((c) => (c.type === type && c.id === id ? update(c) : c)) },
    ),
  };
}

/** The longest catalog name the relay takes. */
export const MAX_CATALOG_NAME = 80;

/** A blank name puts the catalog's own name back; markup and control characters are dropped. */
export function renameCatalog(state: ArrangementState, key: string, type: string, id: string, name: string): ArrangementState {
  const trimmed = name.replace(/[<>\u0000-\u001f\u007f]/g, "").trim().slice(0, MAX_CATALOG_NAME).trim();
  return updateCatalog(state, key, type, id, (c) => ({ ...c, name: trimmed === "" ? c.defaultName : trimmed }));
}

export function toggleHidden(state: ArrangementState, key: string, type: string, id: string): ArrangementState {
  return updateCatalog(state, key, type, id, (c) => (c.hidable ? { ...c, hidden: !c.hidden } : c));
}

export function toggleFiltered(state: ArrangementState, key: string, type: string, id: string): ArrangementState {
  return updateCatalog(state, key, type, id, (c) => (c.filterable ? { ...c, filtered: !c.filtered } : c));
}

/** What Apply sends: the whole Arrangement, so the relay can tell what changed. */
export function applyRequestOf(state: ArrangementState): ApplyChoices {
  const catalogKey = (c: UnseenCatalog): [string, string] => [c.type, c.id];
  return {
    addons: state.addons
      .filter((addon) => addon.wrappable)
      .map((addon) => ({
        key: addon.key,
        catalogs: addon.catalogs.filter((c) => c.filtered).map(catalogKey),
        names: addon.catalogs.filter((c) => c.name !== c.defaultName).map((c): [string, string, string] => [c.type, c.id, c.name]),
        hidden: addon.catalogs.filter((c) => c.hidden).map(catalogKey),
      })),
    order: state.addons.map((addon) => addon.key),
    removed: state.removed,
  };
}

/** True when Apply has something to write: the draft asks for other than the addons as read. */
export function arrangementChanged(read: ArrangementState, draft: ArrangementState): boolean {
  return JSON.stringify(applyRequestOf(read)) !== JSON.stringify(applyRequestOf(draft));
}
