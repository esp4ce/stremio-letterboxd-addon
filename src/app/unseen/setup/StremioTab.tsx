"use client";

import { useState, type ReactNode } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import type { UnseenCatalog } from "../../../lib/unseen-addons";
import { moveAddon, removeAddon, renameCatalog, toggleHidden } from "../../../lib/unseen-arrangement";
import { catalogsUsed, pausedCatalogs } from "../../../lib/unseen-allowance";
import { catalogLabel } from "../../../lib/unseen-configure";
import { EditableName, Toggle } from "../../configure/components/primitives";
import InfoBubble from "../../components/InfoBubble";
import { SupporterPlanCards, useSupporterCheckout } from "../../components/SupporterOffer";
import type { CheckoutOffer } from "../../../lib/billing";
import { AddonsStatus, HideFromHomeButton, RemoveAddonButton, SortableAddon } from "./ArrangementParts";
import type { StremioArrangement } from "./useStremioArrangement";

const ALLOWANCE_INFO =
  "Free: every Stremboxd catalog, plus 3 catalogs of your other addons, Cinemeta included. Supporter: every catalog of every addon, with one subscription for Stremboxd and Unseen.";
const PAUSED_INFO =
  "Your supporter access ended, so this catalog shows everything for now. Your first 3 catalogs keep hiding what you've seen, and nothing was removed: it filters again as soon as you support.";

const catalogKey = (manifestId: string, catalog: UnseenCatalog) => JSON.stringify([manifestId, catalog.type, catalog.id]);

/**
 * The Addons tab under Stremio: the member's addons in their real Stremio order, to arrange in one
 * list — drag to reorder, remove an addon, and per catalog: Hide seen, a name, and whether its row
 * shows on the home screen. The free allowance shows as "N/3 free"; going past it opens the
 * Supporter offer under the list. The side panel's Apply writes the draft.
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
  const checkout = useSupporterCheckout(
    (message, tone) => notify(message, tone === "info" ? "upsell" : "error"),
    onPurchased,
    // The purchase is for the account signed in to Unseen, whatever is signed in on Stremboxd.
    { session: "unseen" },
  );
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (phase === "loading" || phase === "failed") return <AddonsStatus phase={phase} platform="Stremio" />;

  const paused = pausedCatalogs(state);
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = state.addons.map((a) => a.manifestId);
    edit(moveAddon(state, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))));
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="text-[18px] font-medium text-foreground">Addons</h3>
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
                {catalogsUsed(state)}/{allowance.free} free
              </p>
            </InfoBubble>
          )}
        </div>
      </div>
      <p className="mt-1 text-[14px] text-dim">
        Your addons, in your Stremio order. Drag to reorder, rename or hide rows from your home, and tick the catalogs that should hide what you have seen.
      </p>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={state.addons.map((a) => a.manifestId)} strategy={verticalListSortingStrategy}>
          <ol className="mt-4 space-y-3">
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
                    <RemoveAddonButton
                      name={addon.name}
                      onRemove={() => edit(removeAddon(state, addon.manifestId))}
                      disabled={!addon.removable || busy}
                      title={addon.removable ? undefined : "Stremio keeps this addon installed"}
                    />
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
                          <HideFromHomeButton
                            catalog={catalog}
                            onToggle={() => edit(toggleHidden(state, addon.manifestId, catalog.type, catalog.id))}
                            disabled={!catalog.hidable || busy}
                            title={catalog.hidable ? (catalog.hidden ? "Show on home" : "Hide from home, keep in Discover") : "Not on the home screen"}
                          />
                          {catalog.filterable ? (
                            <span className="flex flex-shrink-0 items-center gap-2">
                              <span className="hidden text-[12px] text-dim sm:inline">Hide seen</span>
                              <Toggle
                                enabled={catalog.filtered}
                                onToggle={() => toggleFilter(addon.manifestId, catalog)}
                                label={`Hide seen in ${catalogLabel(catalog)}`}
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
              <h3 id="unseen-offer-title" className="text-[18px] font-medium tracking-[-0.02em] sm:text-[20px]">
                Hide what you have seen, everywhere
              </h3>
            </InfoBubble>
            <button
              type="button"
              onClick={closeOffer}
              className="-m-1.5 flex h-9 w-9 flex-shrink-0 items-center justify-center text-dim transition-colors hover:text-foreground"
              aria-label="Close the offer"
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
          {paused.length > 0 && <p className="mt-1 text-[14px] text-muted">Paused: {paused.map((p) => p.catalog).join(", ")}</p>}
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
    </div>
  );
}
