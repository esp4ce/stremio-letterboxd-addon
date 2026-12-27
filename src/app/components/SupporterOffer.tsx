"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { useRouter } from "next/navigation";
import TransitionLink from "./TransitionLink";
import InfoBubble from "./InfoBubble";
import ProductMark from "./ProductMark";
import CheckoutLoginDialog from "./CheckoutLoginDialog";
import { openCheckout, fetchOffer, CheckoutError, type CheckoutOffer, type Offer } from "../../lib/billing";
import { track } from "../../lib/analytics";
import { OFFERS, SUPPORTER_OFFER, type IncludedProduct } from "../../lib/offers";
import { rememberPurchasedOffer, takeCheckoutIntent } from "../../lib/supporter-storage";

const TOAST_DURATION = 4000;
// Fine print shown as a toast needs longer than a status message to be read.
const INFO_TOAST_DURATION = 7000;

interface ToastItem {
  id: number;
  message: ReactNode;
  tone: "error" | "info";
}

/** Where a checkout's messages go: an error, or a heads-up. */
export type CheckoutNotice = (message: ReactNode, tone: "error" | "info") => void;

/**
 * The checkout of either offer: offer lookup, Polar overlay and the login hand-off (401). After a
 * purchase, /configure welcomes the new Supporter.
 */
export function useSupporterCheckout(notify: CheckoutNotice) {
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const [offer, setOffer] = useState<Offer | null>(null);
  // The offer a logged-out click asked for; non-null keeps the sign-in dialog open.
  const [loginFor, setLoginFor] = useState<CheckoutOffer | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchOffer().then((value) => {
      if (!cancelled) setOffer(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const subscribe = async (offerKind: CheckoutOffer) => {
    track("pricing_subscribe_clicked", { offer: offerKind });
    setOpening(true);
    try {
      // Same tab, same JS context: /configure's poll picks up the in-memory
      // session and applies the supporter session once Polar confirms.
      await openCheckout(() => {
        rememberPurchasedOffer(offerKind);
        router.push("/configure?checkout=success");
      }, offerKind);
    } catch (err) {
      const notLoggedIn = err instanceof CheckoutError && err.status === 401;
      const soldOut = err instanceof CheckoutError && err.status === 410;
      track("checkout_failed", { reason: notLoggedIn ? "not_logged_in" : soldOut ? "sold_out" : "error" });
      if (soldOut) {
        notify("All Founder seats are gone. The yearly plan is still here.", "info");
        setOffer((current) => (current ? { ...current, founderAvailable: false } : { founderAvailable: false }));
      } else if (notLoggedIn) {
        // Sign in right here, then the checkout reopens: no trip to /configure.
        setLoginFor(offerKind);
      } else {
        notify("Couldn't open the checkout right now. Try again in a moment.", "error");
      }
    } finally {
      setOpening(false);
    }
  };

  const loginDialog = (
    <CheckoutLoginDialog
      offer={loginFor}
      onClose={() => setLoginFor(null)}
      onLoggedIn={(entitled) => {
        const pending = loginFor;
        setLoginFor(null);
        if (entitled) {
          notify(
            <>
              You&apos;re already a Supporter.{" "}
              <TransitionLink
                href="/configure"
                className="text-foreground underline underline-offset-2 hover:text-muted"
              >
                Open your settings
              </TransitionLink>
              .
            </>,
            "info"
          );
        } else if (pending) {
          void subscribe(pending);
        }
      }}
    />
  );

  return { opening, founderGone: offer?.founderAvailable === false, subscribe, loginDialog };
}

/**
 * The Free / Supporter comparison and the two offers, with the whole checkout
 * flow: offer lookup, Polar overlay, login hand-off (401) and resume after login.
 * One subscription for Stremboxd, Unseen and Traktboxd: Stremboxd's features compared, then one box
 * for each of the other two.
 */
export default function SupporterOffer() {
  const content = SUPPORTER_OFFER;
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastIdRef = useRef(0);
  // Phone only: the bottom bar keeps the offer in reach until the plan cards scroll into view.
  const plansRef = useRef<HTMLUListElement>(null);
  const [plansInView, setPlansInView] = useState(false);

  useEffect(() => {
    const plans = plansRef.current;
    if (!plans) return;
    const observer = new IntersectionObserver(([entry]) => setPlansInView(entry.isIntersecting));
    observer.observe(plans);
    return () => observer.disconnect();
  }, []);

  const dismissToast = (id: number) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  };

  const showToast = (message: ReactNode, tone: ToastItem["tone"], duration = TOAST_DURATION) => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev, { id, message, tone }]);
    setTimeout(() => dismissToast(id), duration);
  };

  // Every "i" on the page shows its fine print as a toast, so the one-screen layout never shifts.
  const showInfo = (info: string) => showToast(info, "info", INFO_TOAST_DURATION);

  const { opening, founderGone, subscribe, loginDialog } = useSupporterCheckout(showToast);

  // Back from /configure after a login that a 401 asked for: reopen the
  // checkout the user had picked, once. The ref guards the dev double-mount.
  const resumedRef = useRef(false);
  useEffect(() => {
    if (resumedRef.current) return;
    resumedRef.current = true;
    if (new URLSearchParams(window.location.search).get("resume") !== "1") return;
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.hash}`);
    const intent = takeCheckoutIntent();
    // Deferred: subscribe() sets state, which must not happen synchronously inside an effect.
    if (intent) window.setTimeout(() => void subscribe(intent), 0);
    // Mount-only: resuming again on a re-render would reopen the checkout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    // One screen on a computer, from 1280x720: header, the comparison with its box, then the offers,
    // from the top of the pane down to its bottom. Spacing grows with the screen's height, and the
    // comparison's rows share what is left, so no empty band stays under the offers.
    <div className="grid content-start gap-8 lg:flex-1 lg:grid-rows-[auto_minmax(auto,1fr)_auto] lg:gap-[clamp(1.25rem,calc(6vh-1.5rem),3rem)]">
      <div className="lg:flex lg:items-end lg:justify-between lg:gap-8">
        <div>
          <h2 className="text-[28px] font-medium leading-[1.08] tracking-[-0.035em] sm:text-[40px] lg:text-[32px] tall:text-[40px]">
            Support <span translate="no">Stremboxd</span>, <span translate="no">Unseen</span> and <span translate="no">Traktboxd</span>.
          </h2>
          <p className="mt-3 text-[16px] leading-relaxed text-muted lg:mt-1 lg:whitespace-nowrap lg:leading-normal tall:mt-3 tall:leading-relaxed"><Brands text={content.lead} /></p>
        </div>
        {content.footnote && <p className="hidden text-right text-[14px] leading-6 text-dim lg:block">{content.footnote}</p>}
      </div>

      <div className="flex min-h-0 flex-col">
        <h3 className="sr-only">Free compared to Supporter</h3>
        <div
          className={`hidden ${COLUMNS} border-b border-line pb-3 font-mono text-[12px] text-dim sm:grid lg:pb-2`}
          aria-hidden="true"
        >
          <span>Feature</span>
          <span>Free</span>
          <span className="text-foreground">Supporter</span>
        </div>
        {/* One row per feature, straight under the column names: Stremboxd is the only product compared. */}
        {/* On a computer the rows share the column's height, so the offers end at the pane's bottom. */}
        <ul className="lg:grid lg:flex-1 lg:auto-rows-fr">
          {content.groups.map((group) => (
            <Fragment key={group.product}>
              {group.rows.map((row) => (
                <li
                  key={row.feature}
                  className={`grid grid-cols-1 gap-1 border-b border-line py-3 ${COLUMNS} sm:items-center sm:py-4 lg:py-[clamp(0.25rem,calc(3vh-1.25rem),1.5rem)]`}
                >
                  <InfoBubble info={row.info} onOpen={showInfo}>
                    <h4 className="text-[16px] lg:leading-snug tall:text-[18px] tall:leading-normal">{row.feature}</h4>
                  </InfoBubble>
                  {/* Phones show only what Supporter adds. */}
                  <p className="hidden text-[14px] text-dim sm:block lg:text-[15px] lg:leading-snug tall:text-[16px] tall:leading-normal">{row.free}</p>
                  <p className="text-[14px] text-muted sm:text-foreground lg:text-[15px] lg:leading-snug tall:text-[16px] tall:leading-normal">{row.supporter}</p>
                </li>
              ))}
            </Fragment>
          ))}
        </ul>
        {/* Side by side on a computer, so the second box takes no height from the comparison. */}
        <div className="mt-4 grid gap-3 lg:mt-3 lg:grid-cols-2 tall:mt-5">
          {content.included.map((included) => (
            <IncludedProductBox key={included.product} included={included} />
          ))}
        </div>
        {content.footnote && <p className="mt-3 text-[14px] text-dim lg:hidden">{content.footnote}</p>}
      </div>

      <SupporterPlanCards
        ref={plansRef}
        className="lg:h-full"
        opening={opening}
        founderGone={founderGone}
        subscribe={subscribe}
        onInfo={showInfo}
      />

      <div
        aria-hidden={plansInView}
        inert={plansInView}
        className={`fixed inset-x-0 bottom-0 z-40 border-t border-line bg-background/90 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md transition-transform duration-300 ease-out sm:hidden ${plansInView ? "translate-y-full" : "translate-y-0"}`}
      >
        <div className="flex items-center justify-between gap-4">
          <p className="flex min-w-0 items-baseline gap-1.5 whitespace-nowrap">
            <span className="text-[20px] font-medium tracking-[-0.03em] tabular-nums">{OFFERS.supporter.price}</span>
            <span className="text-[14px] text-dim">{OFFERS.supporter.period}</span>
          </p>
          <button
            type="button"
            onClick={() => subscribe("supporter")}
            disabled={opening}
            className="btn btn-primary btn-sm shrink-0"
          >
            {opening ? "Opening\u2026" : "Become a Supporter"}
          </button>
        </div>
      </div>

      {loginDialog}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

/** Another product, included in the same plan: its mark, one sentence and a link to its site. */
function IncludedProductBox({ included }: { included: IncludedProduct }) {
  return (
    <div className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 sm:flex-row sm:items-center sm:justify-between lg:px-5 lg:py-3 tall:py-5">
      <div className="flex items-center gap-4">
        <ProductMark product={included.product} size={32} />
        <div className="min-w-0">
          <h4 className="text-[16px] font-medium">
            <Brands text={included.title} />
          </h4>
          <p className="mt-0.5 text-[14px] leading-snug text-muted">
            <Brands text={included.body} />
          </p>
        </div>
      </div>
      <a href={included.href} className="btn btn-ghost btn-sm shrink-0 self-start sm:self-auto">
        {included.label}
        <svg aria-hidden="true" viewBox="0 0 16 16" className="ml-1.5 h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 11 11 5M6 5h5v5" />
        </svg>
      </a>
    </div>
  );
}

/** The house's product names, which a page translator must leave as they are: "Unseen" is also an English word. */
const BRAND_NAMES = /(Stremboxd|Unseen|Traktboxd)/;

/** A line of copy with each product name kept out of page translation. */
function Brands({ text }: { text: string }) {
  return (
    <>
      {text.split(BRAND_NAMES).map((part, index) =>
        index % 2 === 1 ? (
          <span key={index} translate="no">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** The comparison's three columns, the Supporter one widest so its lines hold on one line on a computer. */
const COLUMNS = "sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1.25fr)] sm:gap-x-8";

/**
 * The two offers side by side, on an equal footing: same card, same button. `className` sizes the
 * list in its page.
 */
export function SupporterPlanCards({
  ref,
  className = "",
  opening,
  founderGone,
  subscribe,
  onInfo,
  stacked = false,
}: {
  ref?: Ref<HTMLUListElement>;
  className?: string;
  /** Price above the button at every width, for a narrow column. */
  stacked?: boolean;
  opening: boolean;
  founderGone: boolean;
  subscribe: (offer: CheckoutOffer) => void;
  /** Shows the fine print as a toast. */
  onInfo: (info: string) => void;
}) {
  return (
    <ul ref={ref} aria-live="polite" className={`grid overflow-hidden rounded-card border border-line sm:grid-cols-2 ${className}`}>
      <PlanCard
        name="Supporter"
        price={OFFERS.supporter.price}
        period={OFFERS.supporter.period}
        detail={OFFERS.supporter.detail}
        info={OFFERS.supporter.info}
        cta={opening ? "Opening checkout\u2026" : "Become a Supporter"}
        disabled={opening}
        onClick={() => subscribe("supporter")}
        onInfo={onInfo}
        stacked={stacked}
        divider
      />
      <PlanCard
        name="Founder"
        price={OFFERS.founder.price}
        period={OFFERS.founder.period}
        detail={OFFERS.founder.detail}
        info={OFFERS.founder.info}
        onInfo={onInfo}
        stacked={stacked}
        cta={founderGone ? "No longer available" : opening ? "Opening checkout\u2026" : "Become a Founder"}
        disabled={opening || founderGone}
        onClick={() => subscribe("founder")}
      />
    </ul>
  );
}

function PlanCard({
  name,
  price,
  period,
  detail,
  info,
  cta,
  disabled,
  onClick,
  divider = false,
  stacked = false,
  onInfo,
}: {
  name: string;
  price: string;
  period: string;
  detail: string;
  info?: string;
  cta: string;
  disabled: boolean;
  onClick: () => void;
  /** Draws the line between the two offers. */
  divider?: boolean;
  /** Price above the button at every width, for a narrow column. */
  stacked?: boolean;
  /** Shows the fine print as a toast. */
  onInfo: (info: string) => void;
}) {
  return (
    <li
      className={`flex min-w-0 flex-col justify-center gap-5 p-5 sm:p-6 ${stacked ? "" : "lg:flex-row lg:items-center lg:justify-between lg:gap-6 lg:px-6 lg:py-2.5 tall:p-8"} ${divider ? "border-b border-line sm:border-b-0 sm:border-r" : ""}`}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        {/* Side by side on a computer, the name and the price take one line. */}
        <div className={`flex min-w-0 flex-col gap-1.5 ${stacked ? "" : "lg:flex-row lg:flex-wrap lg:items-baseline lg:gap-x-4 tall:flex-col tall:gap-1.5"}`}>
          <h3 className="text-[18px] font-medium tracking-[-0.02em] lg:text-[22px] tall:text-[24px]">{name}</h3>
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[24px] font-medium leading-none tracking-[-0.04em] tabular-nums tall:text-[28px]">{price}</span>
            <span className="text-[14px] text-dim">{period}</span>
          </p>
        </div>
        <InfoBubble info={info} onOpen={onInfo}>
          <p className="min-w-0 text-[14px] text-dim lg:text-[16px]">{detail}</p>
        </InfoBubble>
      </div>
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={`btn btn-primary w-full ${stacked ? "" : "lg:w-auto lg:min-w-[180px] lg:shrink-0"}`}
      >
        {cta}
      </button>
    </li>
  );
}

function ToastStack({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: number) => void }) {
  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed inset-x-4 top-4 z-[90] flex flex-col gap-2.5 sm:left-auto sm:right-6 sm:top-6 sm:w-[360px]">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className="pointer-events-auto animate-fade-in relative overflow-hidden rounded-card border border-line-strong bg-background px-4 py-3.5 shadow-2xl"
        >
          <span
            className={`absolute inset-y-0 left-0 w-0.5 ${toast.tone === "info" ? "bg-amber-500/80" : "bg-red-500/80"}`}
          />
          <div className="min-w-0 flex-1 pl-2 pr-8">
            <p className="font-mono text-[12px] text-dim">{toast.tone === "info" ? "Heads up" : "Error"}</p>
            <p className="mt-1 text-sm leading-relaxed text-foreground">{toast.message}</p>
          </div>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            className="absolute right-1.5 top-1.5 flex h-9 w-9 items-center justify-center text-dim transition-colors hover:text-foreground"
            aria-label="Dismiss notification"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      ))}
    </div>
  );
}
