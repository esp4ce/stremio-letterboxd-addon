"use client";

import { useState, type ReactNode } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { catalogRowKey, moveAddon, removeAddon, renameCatalog, toggleHidden } from "../../../lib/unseen-arrangement";
import { addonSummary } from "../../../lib/unseen-collapse";
import { EditableName } from "../../configure/components/primitives";
import type { CheckoutOffer } from "../../../lib/billing";
import {
  AddonsStatus,
  AllowanceCounter,
  CollapseAddonButton,
  HideFromHomeButton,
  HideSeenToggle,
  PausedBadge,
  RemoveAddonButton,
  SortableAddon,
  SupporterOfferSection,
} from "./ArrangementParts";
import type { StremioArrangement } from "./useStremioArrangement";
import { useAddonCollapse } from "./useAddonCollapse";

/**
 * The Addons tab under Stremio: the member's addons in their real Stremio order, to arrange in one
 * list: drag to reorder, remove an addon, and per catalog: Hide seen, a name, and whether its row
 * shows on the home screen. An addon folds down to its header line and a summary of its catalogs.
 * The free allowance shows as "N/3 free"; going past it opens the Supporter offer under the list.
 * The side panel's Apply writes the draft.
 */
export function StremioTab({
  arrangement,
  showInfo,
  notify,
  onPurchased,
}: {
  arrangement: StremioArrangement;
  showInfo: (info: string) => void;
  /** A checkout message (an error, or a heads-up). */
  notify: (message: ReactNode, tone: "error" | "upsell") => void;
  /** A purchase made from the offer here. */
  onPurchased: (offer: CheckoutOffer) => void;
}) {
  const { phase, busy, state, edit, allowance, overAllowance, offerShown, closeOffer, toggleFilter } = arrangement;
  const [editing, setEditing] = useState<{ key: string; name: string } | null>(null);
  const collapse = useAddonCollapse("stremio");
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (phase === "loading" || phase === "failed") return <AddonsStatus phase={phase} platform="Stremio" />;

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = state.addons.map((a) => a.key);
    edit(moveAddon(state, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))));
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="text-[18px] font-medium text-foreground">Addons</h3>
        <div className="flex items-center gap-3">
          {state.addons.length > 1 && <p className="hidden text-[12px] text-dim sm:block">drag to reorder</p>}
          <AllowanceCounter state={state} allowance={allowance} overAllowance={overAllowance} showInfo={showInfo} />
        </div>
      </div>
      <p className="mt-1 text-[14px] text-dim">
        Your addons, in your Stremio order. Drag to reorder, rename or hide rows from your home, and tick the catalogs that should hide what you have seen.
      </p>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={state.addons.map((a) => a.key)} strategy={verticalListSortingStrategy}>
          <ol className="mt-4 space-y-3">
            {state.addons.map((addon) => {
              const collapsed = collapse.isCollapsed({ key: addon.key, catalogCount: addon.catalogs.length });
              const catalogsId = `unseen-stremio-catalogs-${addon.key}`;
              const note = [collapsed && addonSummary(addon.catalogs), !addon.wrappable && "Can't be filtered nor renamed"].filter(Boolean).join(" · ");
              return (
                <SortableAddon
                  key={addon.key}
                  id={addon.key}
                  header={
                    <>
                      <div className="min-w-0 flex-1 pr-2">
                        <p className="truncate text-[14px] font-medium text-foreground">{addon.name}</p>
                        {note && <p className="truncate text-[12px] text-dim">{note}</p>}
                      </div>
                      {addon.catalogs.length > 0 && (
                        <CollapseAddonButton
                          name={addon.name}
                          collapsed={collapsed}
                          controls={catalogsId}
                          onToggle={() => collapse.toggle(addon.key, state.addons.map((a) => a.key))}
                        />
                      )}
                      <RemoveAddonButton
                        name={addon.name}
                        onRemove={() => edit(removeAddon(state, addon.key))}
                        disabled={!addon.removable || busy}
                        title={addon.removable ? undefined : "Stremio keeps this addon installed"}
                      />
                    </>
                  }
                >
                  {addon.catalogs.length > 0 && (
                    <ul id={catalogsId} hidden={collapsed} className="ml-6 mt-1.5 space-y-1.5">
                      {addon.catalogs.map((catalog) => {
                        const key = catalogRowKey(addon, catalog);
                        return (
                          <li key={key} className={`flex items-center gap-2 rounded-control bg-raised px-3 py-2.5 ${catalog.hidden ? "opacity-60" : ""}`}>
                            <div className="min-w-0 flex-1 pr-2">
                              {addon.wrappable ? (
                                <EditableName
                                  catalogId={key}
                                  displayName={catalog.name}
                                  editingCatalogId={editing?.key ?? null}
                                  editingName={editing?.name ?? ""}
                                  onEditingNameChange={(name) => setEditing({ key, name })}
                                  onStartEditing={() => setEditing({ key, name: catalog.name })}
                                  onSave={() => {
                                    if (editing?.key === key) edit(renameCatalog(state, addon.key, catalog.type, catalog.id, editing.name));
                                    setEditing(null);
                                  }}
                                  onCancel={() => setEditing(null)}
                                />
                              ) : (
                                <p className="truncate text-[14px] font-medium text-muted">{catalog.name}</p>
                              )}
                              <div className="flex min-w-0 items-center gap-2">
                                <p className="min-w-0 truncate text-[12px] text-dim">
                                  {catalog.name !== catalog.defaultName ? `${catalog.defaultName} · ` : ""}
                                  {catalog.type}
                                  {catalog.hidden ? " · hidden from home" : ""}
                                </p>
                                <PausedBadge catalog={catalog} showInfo={showInfo} />
                              </div>
                            </div>
                            <HideFromHomeButton
                              catalog={catalog}
                              onToggle={() => edit(toggleHidden(state, addon.key, catalog.type, catalog.id))}
                              disabled={!catalog.hidable || busy}
                              title={catalog.hidable ? (catalog.hidden ? "Show on home" : "Hide from home, keep in Discover") : "Not on the home screen"}
                            />
                            <HideSeenToggle catalog={catalog} onToggle={() => toggleFilter(addon.key, catalog)} />
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </SortableAddon>
              );
            })}
          </ol>
        </SortableContext>
      </DndContext>

      {offerShown && (
        <SupporterOfferSection
          state={state}
          overAllowance={overAllowance}
          onClose={closeOffer}
          showInfo={showInfo}
          notify={notify}
          onPurchased={onPurchased}
        />
      )}
    </div>
  );
}
