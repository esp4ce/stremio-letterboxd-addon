"use client";

import { useEffect, useState, type ReactNode } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { applyChoices, listUnseenAddons, type UnseenAddon, type UnseenCatalog } from "../../../lib/unseen-addons";
import {
  applyRequestOf,
  arrangementOf,
  moveAddon,
  removeAddon,
  renameCatalog,
  toggleFiltered,
  toggleHidden,
  type ArrangementState,
} from "../../../lib/unseen-arrangement";
import { EditableName, GripIcon, Toggle } from "../../configure/components/primitives";
import { TRASH_PATH } from "../../configure/components/constants";
import { BackupsPanel } from "./BackupsPanel";

type Phase = "loading" | "failed" | "ready" | "applying";

const EYE_PATH =
  "M15 12a3 3 0 11-6 0 3 3 0 016 0z M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z";
const EYE_OFF_PATH =
  "M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21";

const catalogKey = (manifestId: string, catalog: UnseenCatalog) => JSON.stringify([manifestId, catalog.type, catalog.id]);

/** One addon of the list, dragged by its grip as a whole, its catalogs with it. */
function SortableAddon({ id, header, children }: { id: string; header: ReactNode; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={isDragging ? "relative z-10 opacity-50" : ""}>
      <div className="flex items-center gap-2 rounded-control bg-raised px-3 py-2.5">
        <button
          type="button"
          {...listeners}
          {...attributes}
          tabIndex={-1}
          className="-my-2 -ml-1 flex h-10 w-8 flex-shrink-0 cursor-grab items-center justify-center text-dim hover:text-muted active:cursor-grabbing touch-none"
          aria-label="Drag to reorder"
        >
          <GripIcon />
        </button>
        {header}
      </div>
      {children}
    </li>
  );
}

/**
 * Unseen setup, step 2: the member's addons in their real Stremio order, to arrange in one list —
 * drag to reorder, remove an addon, and per catalog: Hide seen, a name, and whether its row shows
 * on the home screen. One Apply writes it all; the relay saves a copy of the addon list first, and
 * the Backups section below takes changes back.
 */
export function HideSeenStep({ token }: { token: string }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [state, setState] = useState<ArrangementState>(arrangementOf([]));
  const [editing, setEditing] = useState<{ key: string; name: string } | null>(null);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  /** Bumped when the addons were rewritten (Apply, or the Backups section), to read them again. */
  const [reloads, setReloads] = useState(0);
  /** Bumped after each Apply, so the Backups section shows the new copy. */
  const [writes, setWrites] = useState(0);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    let cancelled = false;
    listUnseenAddons(token)
      .then((addons: UnseenAddon[]) => {
        if (cancelled) return;
        setState(arrangementOf(addons));
        setPhase("ready");
      })
      .catch(() => !cancelled && setPhase("failed"));
    return () => {
      cancelled = true;
    };
  }, [token, reloads]);

  if (phase === "loading") {
    return <p className="py-10 text-center text-[16px] text-muted" role="status">Reading your Stremio addons…</p>;
  }
  if (phase === "failed") {
    return (
      <p className="py-10 text-center text-[16px] text-red-400" role="alert">
        Your Stremio addons could not be read. Reload the page to try again.
      </p>
    );
  }

  const busy = phase !== "ready";
  const edit = (next: ArrangementState) => {
    setMessage(null);
    setState(next);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = state.addons.map((a) => a.manifestId);
    edit(moveAddon(state, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))));
  };

  const apply = async () => {
    setMessage(null);
    setPhase("applying");
    try {
      await applyChoices(token, applyRequestOf(state));
      setMessage({ text: "Done — restart Stremio or refresh its home", failed: false });
      setWrites((n) => n + 1);
      setReloads((n) => n + 1);
    } catch {
      setMessage({ text: "Your addons could not be updated. Nothing was changed; try again.", failed: true });
    } finally {
      setPhase("ready");
    }
  };

  return (
    <div className="mx-auto w-full max-w-[720px] py-10">
      <h1 className="text-[28px] font-medium leading-[1.08] tracking-[-0.035em] sm:text-[40px]">Choose catalogs</h1>
      <p className="mt-3 text-[16px] text-muted">
        Your addons, in your Stremio order. Drag to reorder, rename or hide rows from your home, and tick the catalogs that should hide what you have seen.
      </p>

      <div className="mt-8 flex items-center justify-between gap-3">
        <h2 className="text-[18px] font-medium text-foreground">Addons</h2>
        {state.addons.length > 1 && <p className="text-[12px] text-dim">drag to reorder</p>}
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={state.addons.map((a) => a.manifestId)} strategy={verticalListSortingStrategy}>
          <ol className="mt-3 space-y-3">
            {state.addons.map((addon) => (
              <SortableAddon
                key={addon.manifestId}
                id={addon.manifestId}
                header={
                  <>
                    <div className="min-w-0 flex-1 pr-2">
                      <p className="truncate text-[14px] font-medium text-foreground">{addon.name}</p>
                      {!addon.wrappable && <p className="text-[12px] text-dim">Can&apos;t be filtered nor renamed</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => edit(removeAddon(state, addon.manifestId))}
                      disabled={!addon.removable || busy}
                      title={addon.removable ? undefined : "Stremio keeps this addon installed"}
                      aria-label={`Remove ${addon.name}`}
                      className="-m-2 flex-shrink-0 p-2 text-dim transition-colors hover:text-foreground disabled:opacity-40 disabled:hover:text-dim"
                    >
                      <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={TRASH_PATH} />
                      </svg>
                    </button>
                  </>
                }
              >
                {addon.catalogs.length > 0 && (
                  <ul className="ml-6 mt-1.5 space-y-1.5">
                    {addon.catalogs.map((catalog) => {
                      const key = catalogKey(addon.manifestId, catalog);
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
                                  if (editing?.key === key) edit(renameCatalog(state, addon.manifestId, catalog.type, catalog.id, editing.name));
                                  setEditing(null);
                                }}
                                onCancel={() => setEditing(null)}
                              />
                            ) : (
                              <p className="truncate text-[14px] font-medium text-muted">{catalog.name}</p>
                            )}
                            <p className="text-[12px] text-dim">
                              {catalog.name !== catalog.defaultName ? `${catalog.defaultName} · ` : ""}
                              {catalog.type}
                              {catalog.hidden ? " · hidden from home" : ""}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => edit(toggleHidden(state, addon.manifestId, catalog.type, catalog.id))}
                            disabled={!catalog.hidable || busy}
                            title={catalog.hidable ? (catalog.hidden ? "Show on home" : "Hide from home, keep in Discover") : "Not on the home screen"}
                            aria-label={catalog.hidden ? `Show ${catalog.name} on home` : `Hide ${catalog.name} from home`}
                            aria-pressed={catalog.hidden}
                            className="-m-1 flex-shrink-0 rounded-control p-2 text-dim transition-colors hover:text-foreground disabled:opacity-40 disabled:hover:text-dim"
                          >
                            <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={catalog.hidden ? EYE_OFF_PATH : EYE_PATH} />
                            </svg>
                          </button>
                          {catalog.filterable ? (
                            <span className="flex flex-shrink-0 items-center gap-2">
                              <span className="hidden text-[12px] text-dim sm:inline">Hide seen</span>
                              <Toggle
                                enabled={catalog.filtered}
                                onToggle={() => !busy && edit(toggleFiltered(state, addon.manifestId, catalog.type, catalog.id))}
                                label={`Hide seen in ${catalog.name}`}
                              />
                            </span>
                          ) : (
                            <span className="w-11 flex-shrink-0" aria-hidden="true" />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </SortableAddon>
            ))}
          </ol>
        </SortableContext>
      </DndContext>

      <div className="mt-8">
        <button type="button" onClick={apply} disabled={busy} className="btn btn-primary w-full sm:w-auto">
          {phase === "applying" ? "Applying…" : "Apply"}
        </button>
        {message && (
          <p className={`mt-3 text-[14px] ${message.failed ? "text-red-400" : "text-[18px] font-medium"}`} role={message.failed ? "alert" : "status"}>
            {message.text}
          </p>
        )}
      </div>

      <BackupsPanel token={token} refreshKey={writes} onChanged={() => setReloads((n) => n + 1)} />
    </div>
  );
}
