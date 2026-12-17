"use client";

import { useState } from "react";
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
import { EditableName } from "../../configure/components/primitives";
import InfoBubble from "../../components/InfoBubble";
import { AddonsStatus, HideFromHomeButton, RemoveAddonButton, SortableAddon } from "./ArrangementParts";
import type { NuvioArrangement } from "./useNuvioArrangement";

/** The short label next to an addon; its InfoBubble says the rest. */
const hideSeenLabel = (addon: NuvioAddon) =>
  addon.limit === "home-only" ? "Hide seen: home screen only" : addon.hideSeen === null ? "Can't be filtered on Nuvio" : null;

/**
 * The Addons tab under Nuvio (esp4ce/unseen-core#19): the member's Nuvio addons in their real
 * order, to arrange in one list — drag to reorder, rename or remove an addon, and rename or hide
 * its home rows. Each addon says what Hide seen can do with it on Nuvio. The side panel's Apply
 * writes the draft; when Nuvio refused Unseen's session, the member links Nuvio again.
 */
export function NuvioTab({ arrangement, showInfo, onRelink }: { arrangement: NuvioArrangement; showInfo: (info: string) => void; onRelink: () => void }) {
  const { phase, busy, state, edit } = arrangement;
  const [editing, setEditing] = useState<{ key: string; name: string } | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (phase === "loading" || phase === "failed") return <AddonsStatus phase={phase} platform="Nuvio" />;
  if (phase === "relink") {
    return (
      <div className="py-10 text-center" role="alert">
        <p className="text-[16px] text-muted">Nuvio no longer lets Unseen in. Link Nuvio again to arrange your addons.</p>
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
        {state.addons.length > 1 && <p className="hidden text-[12px] text-dim sm:block">drag to reorder</p>}
      </div>
      <p className="mt-1 text-[14px] text-dim">
        Your Nuvio addons, in your Nuvio order. Drag to reorder, rename an addon, rename or hide rows from your home. Your home rows follow your
        addons&apos; order.
      </p>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={state.addons.map((a) => a.key)} strategy={verticalListSortingStrategy}>
          <ol className="mt-4 space-y-3">
            {state.addons.map((addon) => {
              const label = hideSeenLabel(addon);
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
                      <RemoveAddonButton
                        name={addon.name}
                        onRemove={() => edit(removeNuvioAddon(state, addon.key))}
                        disabled={busy || state.addons.length === 1}
                      />
                    </>
                  }
                >
                  {addon.catalogs.some((c) => c.arrangeable) && (
                    <ul className="ml-6 mt-1.5 space-y-1.5">
                      {addon.catalogs
                        .filter((c) => c.arrangeable)
                        .map((catalog) => {
                          const key = JSON.stringify([addon.key, catalog.type, catalog.id]);
                          return (
                            <li key={key} className={`flex items-center gap-2 rounded-control bg-raised px-3 py-2.5 ${catalog.hidden ? "opacity-60" : ""}`}>
                              <div className="min-w-0 flex-1 pr-2">
                                {editableName(key, catalog.name, (name) => edit(renameNuvioCatalog(state, addon.key, catalog.type, catalog.id, name)))}
                                <p className="min-w-0 truncate text-[12px] text-dim">
                                  {catalog.name !== catalog.defaultName ? `${catalog.defaultName} · ` : ""}
                                  {catalog.type}
                                  {catalog.hidden ? " · hidden from home" : ""}
                                </p>
                              </div>
                              <HideFromHomeButton
                                catalog={catalog}
                                onToggle={() => edit(toggleNuvioHidden(state, addon.key, catalog.type, catalog.id))}
                                disabled={busy}
                                title={catalog.hidden ? "Show on home" : "Hide from home"}
                              />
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
    </div>
  );
}
