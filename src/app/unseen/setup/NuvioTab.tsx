"use client";

import { useState, type ReactNode } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import {
  hideSeenOnNuvio,
  moveNuvioAddon,
  removeNuvioAddon,
  renameNuvioAddon,
  renameNuvioCatalog,
  toggleNuvioHidden,
  type NuvioAddon,
} from "../../../lib/unseen-nuvio";
import { addonSummary } from "../../../lib/unseen-collapse";
import { EditableName } from "../../configure/components/primitives";
import type { CheckoutOffer } from "../../../lib/billing";
import InfoBubble from "../../components/InfoBubble";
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
import type { NuvioArrangement } from "./useNuvioArrangement";
import { useAddonCollapse } from "./useAddonCollapse";

/** The short label next to an addon Hide seen cannot fully filter; its InfoBubble says why (Discover, for a split addon). */
const hideSeenLabel = (addon: NuvioAddon) => {
  if (addon.hideSeen === null) return "Can't be filtered on Nuvio";
  if (addon.hideSeen === "split") return "Hide seen through a copy";
  return null;
};

/**
 * The Addons tab under Nuvio (esp4ce/unseen-core#19): the member's Nuvio addons in their real
 * order, to arrange in one list: drag to reorder, rename or remove an addon, and per catalog: Hide
 * seen, and for a home row its name and whether it shows on the home screen. The free allowance
 * shows as "N/3 free", as under Stremio. Each addon Hide seen cannot fully filter says why. An addon
 * folds down to its header line and a summary of its catalogs, as under Stremio. The side
 * panel's Apply writes the draft; when Nuvio refused Unseen's session, the member links Nuvio again.
 */
export function NuvioTab({
  arrangement,
  showInfo,
  onRelink,
  notify,
  onPurchased,
}: {
  arrangement: NuvioArrangement;
  showInfo: (info: string) => void;
  onRelink: () => void;
  /** A checkout message (an error, or a heads-up). */
  notify: (message: ReactNode, tone: "error" | "upsell") => void;
  /** A purchase made from the offer here. */
  onPurchased: (offer: CheckoutOffer) => void;
}) {
  const { phase, busy, state, edit, allowance, overAllowance, offerShown, closeOffer, toggleFilter } = arrangement;
  const [editing, setEditing] = useState<{ key: string; name: string } | null>(null);
  const collapse = useAddonCollapse("nuvio");
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (phase === "loading" || phase === "failed") return <AddonsStatus phase={phase} platform="Nuvio" />;
  if (phase === "relink") {
    return (
      <div className="py-10 text-center" role="alert">
        <p className="text-[16px] text-muted">Nuvio no longer lets Unseen in. Link Nuvio again to filter and arrange your addons.</p>
        <button type="button" onClick={onRelink} className="btn btn-primary mt-4">
          Link Nuvio again
        </button>
      </div>
    );
  }

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const keys = state.addons.map((a) => a.key);
    edit(moveNuvioAddon(state, keys.indexOf(String(active.id)), keys.indexOf(String(over.id))));
  };
  const editableName = (key: string, name: string, onSave: (name: string) => void) => (
    <EditableName
      catalogId={key}
      displayName={name}
      editingCatalogId={editing?.key ?? null}
      editingName={editing?.name ?? ""}
      onEditingNameChange={(next) => setEditing({ key, name: next })}
      onStartEditing={() => setEditing({ key, name })}
      onSave={() => {
        if (editing?.key === key) onSave(editing.name);
        setEditing(null);
      }}
      onCancel={() => setEditing(null)}
    />
  );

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
        Your Nuvio addons, in your Nuvio order. Drag to reorder, rename an addon, rename or hide rows from your home, and tick the catalogs that
        should hide what you have seen. Your home rows follow your addons&apos; order.
      </p>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={state.addons.map((a) => a.key)} strategy={verticalListSortingStrategy}>
          <ol className="mt-4 space-y-3">
            {state.addons.map((addon) => {
              const label = hideSeenLabel(addon);
              const catalogs = addon.catalogs.filter((c) => c.arrangeable || c.filterable);
              const collapsed = collapse.isCollapsed({ key: addon.key, catalogCount: catalogs.length });
              const catalogsId = `unseen-nuvio-catalogs-${addon.key}`;
              return (
                <SortableAddon
                  key={addon.key}
                  id={addon.key}
                  header={
                    <>
                      <div className="min-w-0 flex-1 pr-2">
                        {addon.manifestId !== null ? (
                          editableName(`addon:${addon.key}`, addon.name, (name) => edit(renameNuvioAddon(state, addon.key, name)))
                        ) : (
                          <p className="truncate text-[14px] font-medium text-foreground">{addon.name}</p>
                        )}
                        {collapsed && <p className="truncate text-[12px] text-dim">{addonSummary(catalogs)}</p>}
                        <div className="flex min-w-0 items-center gap-2">
                          {addon.name !== addon.defaultName && addon.manifestId !== null && (
                            <p className="min-w-0 truncate text-[12px] text-dim">{addon.defaultName}</p>
                          )}
                          {!addon.enabled && <p className="text-[12px] text-dim">Turned off in Nuvio</p>}
                          {label && (
                            <InfoBubble info={hideSeenOnNuvio(addon)} onOpen={showInfo}>
                              <span className="flex-shrink-0 text-[12px] text-dim">{label}</span>
                            </InfoBubble>
                          )}
                        </div>
                      </div>
                      {catalogs.length > 0 && (
                        <CollapseAddonButton
                          name={addon.name}
                          collapsed={collapsed}
                          controls={catalogsId}
                          onToggle={() => collapse.toggle(addon.key, state.addons.map((a) => a.key))}
                        />
                      )}
                      <RemoveAddonButton
                        name={addon.name}
                        onRemove={() => edit(removeNuvioAddon(state, addon.key))}
                        disabled={busy || state.addons.length === 1}
                      />
                    </>
                  }
                >
                  {catalogs.length > 0 && (
                    <ul id={catalogsId} hidden={collapsed} className="ml-6 mt-1.5 space-y-1.5">
                      {catalogs.map((catalog) => {
                        const key = JSON.stringify([addon.key, catalog.type, catalog.id]);
                        return (
                          <li key={key} className={`flex items-center gap-2 rounded-control bg-raised px-3 py-2.5 ${catalog.hidden ? "opacity-60" : ""}`}>
                            <div className="min-w-0 flex-1 pr-2">
                              {catalog.arrangeable ? (
                                editableName(key, catalog.name, (name) => edit(renameNuvioCatalog(state, addon.key, catalog.type, catalog.id, name)))
                              ) : (
                                <p className="truncate text-[14px] font-medium text-muted">{catalog.name}</p>
                              )}
                              <div className="flex min-w-0 items-center gap-2">
                                <p className="min-w-0 truncate text-[12px] text-dim">
                                  {catalog.name !== catalog.defaultName ? `${catalog.defaultName} · ` : ""}
                                  {catalog.type}
                                  {catalog.arrangeable ? (catalog.hidden ? " · hidden from home" : "") : " · not on the home screen"}
                                </p>
                                <PausedBadge catalog={catalog} showInfo={showInfo} />
                              </div>
                            </div>
                            {catalog.arrangeable ? (
                              <HideFromHomeButton
                                catalog={catalog}
                                onToggle={() => edit(toggleNuvioHidden(state, addon.key, catalog.type, catalog.id))}
                                disabled={busy}
                                title={catalog.hidden ? "Show on home" : "Hide from home"}
                              />
                            ) : (
                              <span className="w-[30px] flex-shrink-0" aria-hidden="true" />
                            )}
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
