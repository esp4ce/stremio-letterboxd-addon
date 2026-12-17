"use client";

import { useEffect, useState, type ReactNode } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { applyChoices, listUnseenAddons, UnseenRequestError, type UnseenAddons, type UnseenCatalog, type UnseenToken } from "../../../lib/unseen-addons";
import {
  applyRequestOf,
  arrangementOf,
  moveAddon,
  removeAddon,
  renameCatalog,
  toggleHidden,
  type ArrangementState,
} from "../../../lib/unseen-arrangement";
import { EditableName, GripIcon, Toggle } from "../../configure/components/primitives";
import { TRASH_PATH } from "../../configure/components/constants";
import { allowanceOf, catalogsUsed, filterChoice, pausedCatalogs, withFirstChoices, type Allowance } from "../../../lib/unseen-allowance";
import { BackupsPanel } from "./BackupsPanel";
import { SeenSetSettingsPanel } from "./SeenSetSettingsPanel";
import { AddonWatchPanel } from "./AddonWatchPanel";
import InfoBubble from "../../components/InfoBubble";
import { ToastStack, useToasts } from "../../components/Toasts";
import { SupporterPlanCards, useSupporterCheckout } from "../../components/SupporterOffer";
import { waitForSupporter } from "../../../lib/unseen-session";

type Phase = "loading" | "failed" | "ready" | "applying";

const EYE_PATH =
  "M15 12a3 3 0 11-6 0 3 3 0 016 0z M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z";
const EYE_OFF_PATH =
  "M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21";

/** How long a toast stays: messages, and fine print behind an "i". */
const NOTICE_MS = 6000;
const INFO_MS = 8000;

const ALLOWANCE_INFO =
  "Free: every Stremboxd catalog, plus 3 catalogs of your other addons, Cinemeta included. Supporter: every catalog of every addon, with one subscription for Stremboxd and Unseen.";
const PAUSED_INFO =
  "Your supporter access ended, so this catalog shows everything for now. Your first 3 catalogs keep hiding what you've seen, and nothing was removed: it filters again as soon as you support.";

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
export function HideSeenStep({ token, letterboxd }: { token: UnseenToken; letterboxd: { linked: boolean; supporter: boolean } }) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [state, setState] = useState<ArrangementState>(arrangementOf([]));
  /** Bumped when the addons were rewritten (Apply, or the Backups section), to read them again. */
  const [reloads, setReloads] = useState(0);
  /** Bumped after each Apply, so the Backups section shows the new copy. */
  const [writes, setWrites] = useState(0);
  const [allowance, setAllowance] = useState<Allowance>({ free: 3, counted: true });
  const [editing, setEditing] = useState<{ key: string; name: string } | null>(null);
  /** The member tried to go past the free allowance: the counter stands out and the offer opens. */
  const [overAllowance, setOverAllowance] = useState(false);
  const [offerClosed, setOfferClosed] = useState(false);
  const { toasts, show: showToast, dismiss: dismissToast } = useToasts();
  const showInfo = (info: string) => showToast(info, "upsell", INFO_MS);
  const checkout = useSupporterCheckout(
    (message, tone) => showToast(message, tone === "info" ? "upsell" : "error", NOTICE_MS),
    () => {
      showToast("Thank you! Every catalog you tick hides what you have seen within a few minutes.", "success", NOTICE_MS);
      setOverAllowance(false);
      // Asks billing again until Polar shows the purchase, so the relay sees it at its next check.
      void waitForSupporter().finally(() => setReloads((n) => n + 1));
    },
    // The purchase is for the account signed in to Unseen, whatever is signed in on Stremboxd.
    { session: "unseen" },
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    let cancelled = false;
    listUnseenAddons(token)
      .then((view: UnseenAddons) => {
        if (cancelled) return;
        // A first visit starts with Cinemeta's popular catalogs ticked; nothing is written before Apply.
        setState(withFirstChoices(arrangementOf(view.addons)));
        setAllowance(allowanceOf(view));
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
  const edit = (next: ArrangementState) => setState(next);
  const used = catalogsUsed(state);
  const paused = pausedCatalogs(state);
  const offerShown = !offerClosed && allowance.counted && (overAllowance || paused.length > 0);
  const toggleFilter = (manifestId: string, catalog: UnseenCatalog) => {
    if (busy) return;
    const { state: next, blocked } = filterChoice(state, allowance, manifestId, catalog.type, catalog.id);
    if (blocked) {
      // The switch stays off; the rest of the list is kept as is.
      setOverAllowance(true);
      setOfferClosed(false);
      return;
    }
    edit(next);
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = state.addons.map((a) => a.manifestId);
    edit(moveAddon(state, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))));
  };

  const apply = async () => {
    setPhase("applying");
    try {
      await applyChoices(token, applyRequestOf(state));
      showToast("Done — restart Stremio or refresh its home", "success", NOTICE_MS);
      setOverAllowance(false);
      setWrites((n) => n + 1);
      setReloads((n) => n + 1);
    } catch (error) {
      const code = error instanceof UnseenRequestError ? error.code : null;
      if (code === "FREE_ALLOWANCE_EXCEEDED") {
        setOverAllowance(true);
        setOfferClosed(false);
        showToast("Your free catalogs are all in use. Turn one off, or support to hide seen titles everywhere.", "upsell", NOTICE_MS);
      } else if (code === "SUPPORTER_ACCESS_UNKNOWN") {
        showToast("Your supporter access couldn't be checked. Nothing was changed; try again in a moment.", "error", NOTICE_MS);
      } else {
        showToast("Your addons could not be updated. Nothing was changed; try again.", "error", NOTICE_MS);
      }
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

      <div className="mt-8 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="text-[18px] font-medium text-foreground">Addons</h2>
        <div className="flex items-center gap-3">
          {state.addons.length > 1 && <p className="hidden text-[12px] text-dim sm:block">drag to reorder</p>}
          {allowance.counted && (
            <InfoBubble info={ALLOWANCE_INFO} onOpen={showInfo}>
              <p
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[12px] tabular-nums transition-colors ${
                  overAllowance ? "border-amber-500/60 text-amber-400" : "border-line text-dim"
                }`}
                aria-live="polite"
              >
                {used}/{allowance.free} free
              </p>
            </InfoBubble>
          )}
        </div>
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
                            <div className="flex min-w-0 items-center gap-2">
                              <p className="min-w-0 truncate text-[12px] text-dim">
                                {catalog.name !== catalog.defaultName ? `${catalog.defaultName} · ` : ""}
                                {catalog.type}
                                {catalog.hidden ? " · hidden from home" : ""}
                              </p>
                              {catalog.paused && catalog.filtered && (
                                <InfoBubble info={PAUSED_INFO} onOpen={showInfo}>
                                  <span className="flex-shrink-0 rounded-full border border-amber-500/40 px-1.5 text-[11px] leading-[18px] text-amber-400">
                                    Paused
                                  </span>
                                </InfoBubble>
                              )}
                            </div>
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
                                onToggle={() => toggleFilter(addon.manifestId, catalog)}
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

      {offerShown && (
        <section className="animate-fade-in mt-6 rounded-card border border-line p-4 sm:p-5" aria-labelledby="unseen-offer-title">
          <div className="flex items-start justify-between gap-3">
            <InfoBubble info={paused.length > 0 && !overAllowance ? PAUSED_INFO : ALLOWANCE_INFO} onOpen={showInfo}>
              <h2 id="unseen-offer-title" className="text-[18px] font-medium tracking-[-0.02em] sm:text-[20px]">
                Hide what you have seen, everywhere
              </h2>
            </InfoBubble>
            <button
              type="button"
              onClick={() => setOfferClosed(true)}
              className="-m-1.5 flex h-9 w-9 flex-shrink-0 items-center justify-center text-dim transition-colors hover:text-foreground"
              aria-label="Close the offer"
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
          {paused.length > 0 && (
            <p className="mt-1 text-[14px] text-muted">
              Paused: {paused.map((p) => p.catalog).join(", ")}
            </p>
          )}
          <SupporterPlanCards
            className="mt-4"
            stacked
            opening={checkout.opening}
            founderGone={checkout.founderGone}
            subscribe={(offer) => void checkout.subscribe(offer)}
            onInfo={showInfo}
          />
          {checkout.loginDialog}
        </section>
      )}

      <SeenSetSettingsPanel token={token} letterboxd={letterboxd} notify={showToast} />
      <AddonWatchPanel
        token={token}
        refreshKey={writes + reloads}
        onChanged={() => {
          setWrites((n) => n + 1);
          setReloads((n) => n + 1);
        }}
        notify={showToast}
      />

      <div className="mt-8">
        <button type="button" onClick={apply} disabled={busy} className="btn btn-primary w-full sm:w-auto">
          {phase === "applying" ? "Applying…" : "Apply"}
        </button>
      </div>

      <BackupsPanel token={token} refreshKey={writes} onChanged={() => setReloads((n) => n + 1)} notify={showToast} />
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
