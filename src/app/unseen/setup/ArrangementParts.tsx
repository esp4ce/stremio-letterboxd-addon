"use client";

import type { ReactNode } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripIcon, Toggle } from "../../configure/components/primitives";
import { TRASH_PATH } from "../../configure/components/constants";
import { catalogLabel } from "../../../lib/unseen-configure";
import { catalogsUsed, pausedCatalogs, type Allowance, type AllowanceState } from "../../../lib/unseen-allowance";
import type { CheckoutOffer } from "../../../lib/billing";
import InfoBubble from "../../components/InfoBubble";
import { SupporterPlanCards, useSupporterCheckout } from "../../components/SupporterOffer";

export const ALLOWANCE_INFO =
  "Free: every Stremboxd catalog, plus 3 catalogs of your other addons, Cinemeta included. Supporter: every catalog of every addon, with one subscription for Stremboxd and Unseen.";
export const PAUSED_INFO =
  "Your supporter access ended, so this catalog shows everything for now. Your first 3 catalogs keep hiding what you've seen, and nothing was removed: it filters again as soon as you support.";

const EYE_PATH =
  "M15 12a3 3 0 11-6 0 3 3 0 016 0z M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z";
const EYE_OFF_PATH =
  "M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21";

/** One addon of an Arrangement list (Stremio's or Nuvio's), dragged by its grip as a whole, its catalogs with it. */
export function SortableAddon({ id, header, children }: { id: string; header: ReactNode; children: ReactNode }) {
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

/** The trash button that takes an addon out of the list. */
export function RemoveAddonButton({ name, onRemove, disabled, title }: { name: string; onRemove: () => void; disabled: boolean; title?: string }) {
  return (
    <button
      type="button"
      onClick={onRemove}
      disabled={disabled}
      title={title}
      aria-label={`Remove ${name}`}
      className="-m-2 flex-shrink-0 p-2 text-dim transition-colors hover:text-foreground disabled:opacity-40 disabled:hover:text-dim"
    >
      <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={TRASH_PATH} />
      </svg>
    </button>
  );
}

/** The chevron that folds an addon down to its header line, or opens its catalogs again. */
export function CollapseAddonButton({
  name,
  collapsed,
  controls,
  onToggle,
}: {
  name: string;
  collapsed: boolean;
  /** The id of the addon's catalog list. */
  controls: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={collapsed ? `Expand ${name}` : `Collapse ${name}`}
      aria-expanded={!collapsed}
      aria-controls={controls}
      className="-m-1 flex-shrink-0 rounded-control p-2 text-dim transition-colors hover:text-foreground"
    >
      <svg className={`h-3.5 w-3.5 transition-transform ${collapsed ? "" : "rotate-180"}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
      </svg>
    </button>
  );
}

/** The eye that hides a catalog's row from the home screen, or shows it again. */
export function HideFromHomeButton({
  catalog,
  onToggle,
  disabled,
  title,
}: {
  catalog: { name: string; type: string; hidden: boolean };
  onToggle: () => void;
  disabled: boolean;
  title: string;
}) {
  const label = catalogLabel(catalog);
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      title={title}
      aria-label={catalog.hidden ? `Show ${label} on home` : `Hide ${label} from home`}
      aria-pressed={catalog.hidden}
      className="-m-1 flex-shrink-0 rounded-control p-2 text-dim transition-colors hover:text-foreground disabled:opacity-40 disabled:hover:text-dim"
    >
      <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={catalog.hidden ? EYE_OFF_PATH : EYE_PATH} />
      </svg>
    </button>
  );
}

/** What a tab shows while a platform's addons are read, or when they could not be. */
export function AddonsStatus({ phase, platform }: { phase: "loading" | "failed"; platform: "Stremio" | "Nuvio" }) {
  return phase === "loading" ? (
    <p className="py-10 text-center text-[16px] text-muted" role="status">
      Reading your {platform} addons…
    </p>
  ) : (
    <p className="py-10 text-center text-[16px] text-red-400" role="alert">
      Your {platform} addons could not be read. Reload the page to try again.
    </p>
  );
}

/** The "N/3 free" counter of a free member, which stands out once they tried to go past it. */
export function AllowanceCounter({
  state,
  allowance,
  overAllowance,
  showInfo,
}: {
  state: AllowanceState;
  allowance: Allowance;
  overAllowance: boolean;
  showInfo: (info: string) => void;
}) {
  if (!allowance.counted) return null;
  return (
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
  );
}

/** The badge of a catalog past a former Supporter's allowance, served unfiltered for now. */
export function PausedBadge({ catalog, showInfo }: { catalog: { paused: boolean; filtered: boolean }; showInfo: (info: string) => void }) {
  if (!catalog.paused || !catalog.filtered) return null;
  return (
    <InfoBubble info={PAUSED_INFO} onOpen={showInfo}>
      <span className="flex-shrink-0 rounded-full border border-amber-500/40 px-1.5 text-[11px] leading-[18px] text-amber-400">Paused</span>
    </InfoBubble>
  );
}

/** The Hide seen switch of a catalog, or the room it would take when it cannot be filtered. */
export function HideSeenToggle({
  catalog,
  onToggle,
}: {
  catalog: { name: string; type: string; filterable: boolean; filtered: boolean };
  onToggle: () => void;
}) {
  if (!catalog.filterable) return <span className="w-11 flex-shrink-0" aria-hidden="true" />;
  return (
    <span className="flex flex-shrink-0 items-center gap-2">
      <span className="hidden text-[12px] text-dim sm:inline">Hide seen</span>
      <Toggle enabled={catalog.filtered} onToggle={onToggle} label={`Hide seen in ${catalogLabel(catalog)}`} />
    </span>
  );
}

/**
 * The Supporter offer under an addon list (Stremio's or Nuvio's): shown once a free member tried to
 * go past the allowance, or while catalogs are paused.
 */
export function SupporterOfferSection({
  state,
  overAllowance,
  onClose,
  showInfo,
  notify,
  onPurchased,
}: {
  state: AllowanceState;
  overAllowance: boolean;
  onClose: () => void;
  showInfo: (info: string) => void;
  /** A checkout message (an error, or a heads-up). */
  notify: (message: ReactNode, tone: "error" | "upsell") => void;
  /** A purchase made from the offer here. */
  onPurchased: (offer: CheckoutOffer) => void;
}) {
  const checkout = useSupporterCheckout(
    (message, tone) => notify(message, tone === "info" ? "upsell" : "error"),
    onPurchased,
    // The purchase is for the account signed in to Unseen, whatever is signed in on Stremboxd.
    { session: "unseen" },
  );
  const paused = pausedCatalogs(state);
  return (
    <section className="animate-fade-in mt-6 rounded-card border border-line p-4 sm:p-5" aria-labelledby="unseen-offer-title">
      <div className="flex items-start justify-between gap-3">
        <InfoBubble info={paused.length > 0 && !overAllowance ? PAUSED_INFO : ALLOWANCE_INFO} onOpen={showInfo}>
          <h3 id="unseen-offer-title" className="text-[18px] font-medium tracking-[-0.02em] sm:text-[20px]">
            Hide what you have seen, everywhere
          </h3>
        </InfoBubble>
        <button
          type="button"
          onClick={onClose}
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
  );
}
