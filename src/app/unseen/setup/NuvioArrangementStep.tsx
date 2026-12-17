"use client";

import { useEffect, useState, type ReactNode } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { UnseenRequestError, type UnseenToken } from "../../../lib/unseen-addons";
import {
  applyNuvioArrangement,
  hideSeenOnNuvio,
  listNuvioAddons,
  listNuvioBackups,
  moveNuvioAddon,
  nuvioApplyRequestOf,
  nuvioArrangementOf,
  removeNuvioAddon,
  renameNuvioAddon,
  renameNuvioCatalog,
  restoreNuvio,
  toggleNuvioHidden,
  undoNuvioWrite,
  type NuvioAddon,
  type NuvioArrangementState,
} from "../../../lib/unseen-nuvio";
import { EditableName, GripIcon } from "../../configure/components/primitives";
import { TRASH_PATH } from "../../configure/components/constants";
import { BackupsPanel, type BackupsSource } from "./BackupsPanel";
import InfoBubble from "../../components/InfoBubble";
import { ToastStack, useToasts } from "../../components/Toasts";

type Phase = "loading" | "failed" | "relink" | "ready" | "applying";

const EYE_PATH =
  "M15 12a3 3 0 11-6 0 3 3 0 016 0z M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z";
const EYE_OFF_PATH =
  "M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21";

const NOTICE_MS = 6000;
const INFO_MS = 8000;

const NUVIO_BACKUPS: BackupsSource = { list: listNuvioBackups, undo: undoNuvioWrite, restore: restoreNuvio };

/** The short label next to an addon; its InfoBubble says the rest. */
const hideSeenLabel = (addon: NuvioAddon) =>
  addon.limit === "home-only" ? "Hide seen: home screen only" : addon.hideSeen === null ? "Can't be filtered on Nuvio" : null;

/** One addon of the list, dragged by its grip as a whole, its rows with it. */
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
 * Unseen setup on Nuvio (esp4ce/unseen-core#19): the member's Nuvio addons in their real order, to
 * arrange in one list — drag to reorder, rename or remove an addon, and rename or hide its home
 * rows. Each addon says what Hide seen can do with it on Nuvio. One Apply writes it all; the relay
 * saves a copy of the addon list and home rows first, and the Backups section takes changes back.
 */
export function NuvioArrangementStep({ token, onRelink }: { token: UnseenToken; onRelink: () => void }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [state, setState] = useState<NuvioArrangementState>(nuvioArrangementOf([]));
  const [reloads, setReloads] = useState(0);
  const [writes, setWrites] = useState(0);
  const [editing, setEditing] = useState<{ key: string; name: string } | null>(null);
  const { toasts, show: showToast, dismiss: dismissToast } = useToasts();
  const showInfo = (info: string) => showToast(info, "upsell", INFO_MS);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    let cancelled = false;
    listNuvioAddons(token)
      .then((addons) => {
        if (cancelled) return;
        setState(nuvioArrangementOf(addons));
        setPhase("ready");
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setPhase(error instanceof UnseenRequestError && error.code === "NUVIO_SESSION_EXPIRED" ? "relink" : "failed");
      });
    return () => {
      cancelled = true;
    };
  }, [token, reloads]);

  if (phase === "loading") {
    return <p className="py-10 text-center text-[16px] text-muted" role="status">Reading your Nuvio addons…</p>;
  }
  if (phase === "failed") {
    return (
      <p className="py-10 text-center text-[16px] text-red-400" role="alert">
        Your Nuvio addons could not be read. Reload the page to try again.
      </p>
    );
  }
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

  const busy = phase !== "ready";
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const keys = state.addons.map((a) => a.key);
    setState(moveNuvioAddon(state, keys.indexOf(String(active.id)), keys.indexOf(String(over.id))));
  };
  const editableName = (key: string, name: string, onSave: (name: string) => void, className?: string) => (
    <div className={className}>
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
    </div>
  );

  const apply = async () => {
    setPhase("applying");
    try {
      await applyNuvioArrangement(token, nuvioApplyRequestOf(state));
      showToast("Done — restart Nuvio to see your new home", "success", NOTICE_MS);
      setWrites((n) => n + 1);
      setReloads((n) => n + 1);
    } catch (error) {
      if (error instanceof UnseenRequestError && error.code === "NUVIO_SESSION_EXPIRED") {
        setPhase("relink");
        return;
      }
      showToast("Your Nuvio addons could not be updated. Nothing was changed; try again.", "error", NOTICE_MS);
    }
    setPhase("ready");
  };

  return (
    <div className="mx-auto w-full max-w-[720px] py-10">
      <h1 className="text-[28px] font-medium leading-[1.08] tracking-[-0.035em] sm:text-[40px]">Arrange Nuvio</h1>
      <p className="mt-3 text-[16px] text-muted">
        Your Nuvio addons, in your Nuvio order. Drag to reorder, rename an addon, rename or hide rows from your home. Your home rows follow
        your addons&apos; order.
      </p>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-[18px] font-medium text-foreground">Addons</h2>
        {state.addons.length > 1 && <p className="hidden text-[12px] text-dim sm:block">drag to reorder</p>}
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={state.addons.map((a) => a.key)} strategy={verticalListSortingStrategy}>
          <ol className="mt-3 space-y-3">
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
                          editableName(`addon:${addon.key}`, addon.name, (name) => setState(renameNuvioAddon(state, addon.key, name)))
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
                      <button
                        type="button"
                        onClick={() => setState(removeNuvioAddon(state, addon.key))}
                        disabled={busy || state.addons.length === 1}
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
                  {addon.catalogs.some((c) => c.arrangeable) && (
                    <ul className="ml-6 mt-1.5 space-y-1.5">
                      {addon.catalogs
                        .filter((c) => c.arrangeable)
                        .map((catalog) => {
                          const key = JSON.stringify([addon.key, catalog.type, catalog.id]);
                          return (
                            <li key={key} className={`flex items-center gap-2 rounded-control bg-raised px-3 py-2.5 ${catalog.hidden ? "opacity-60" : ""}`}>
                              <div className="min-w-0 flex-1 pr-2">
                                {editableName(key, catalog.name, (name) => setState(renameNuvioCatalog(state, addon.key, catalog.type, catalog.id, name)))}
                                <p className="min-w-0 truncate text-[12px] text-dim">
                                  {catalog.name !== catalog.defaultName ? `${catalog.defaultName} · ` : ""}
                                  {catalog.type}
                                  {catalog.hidden ? " · hidden from home" : ""}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => setState(toggleNuvioHidden(state, addon.key, catalog.type, catalog.id))}
                                disabled={busy}
                                title={catalog.hidden ? "Show on home" : "Hide from home"}
                                aria-label={catalog.hidden ? `Show ${catalog.name} on home` : `Hide ${catalog.name} from home`}
                                aria-pressed={catalog.hidden}
                                className="-m-1 flex-shrink-0 rounded-control p-2 text-dim transition-colors hover:text-foreground disabled:opacity-40"
                              >
                                <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={catalog.hidden ? EYE_OFF_PATH : EYE_PATH} />
                                </svg>
                              </button>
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

      <div className="mt-8">
        <button type="button" onClick={apply} disabled={busy} className="btn btn-primary w-full sm:w-auto">
          {phase === "applying" ? "Applying…" : "Apply"}
        </button>
      </div>

      <BackupsPanel
        token={token}
        refreshKey={writes}
        onChanged={() => setReloads((n) => n + 1)}
        notify={showToast}
        platform="Nuvio"
        source={NUVIO_BACKUPS}
      />
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
