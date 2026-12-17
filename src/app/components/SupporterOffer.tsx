"use client";

import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { useRouter } from "next/navigation";
import TransitionLink from "./TransitionLink";
import InfoBubble from "./InfoBubble";
import CheckoutLoginDialog from "./CheckoutLoginDialog";
import { openCheckout, fetchOffer, CheckoutError, type CheckoutOffer, type CheckoutOptions, type Offer } from "../../lib/billing";
import { track } from "../../lib/analytics";
import { OFFERS, supporterOfferContent } from "../../lib/offers";
import { siteUrl, unseenUrl, type Site } from "../../lib/sites";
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
 * purchase, `onPurchased` runs; by default /configure welcomes the new Supporter. With
 * `session: "unseen"`, the purchase is for the account signed in to Unseen: no Letterboxd sign-in.
 */
export function useSupporterCheckout(
  notify: CheckoutNotice,
  onPurchased?: (offer: CheckoutOffer) => void,
  options: CheckoutOptions = {},
) {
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
        if (onPurchased) onPurchased(offerKind);
        else router.push("/configure?checkout=success");
      }, offerKind, options);
    } catch (err) {
      const notLoggedIn = err instanceof CheckoutError && err.status === 401;
      const soldOut = err instanceof CheckoutError && err.status === 410;
      track("checkout_failed", { reason: notLoggedIn ? "not_logged_in" : soldOut ? "sold_out" : "error" });
      if (soldOut) {
        notify("All Founder seats are gone. The yearly plan is still here.", "info");
        setOffer((current) => (current ? { ...current, founderAvailable: false } : { founderAvailable: false }));
      } else if (notLoggedIn && options.session === "unseen") {
        // A visitor who never linked, or a session that ended: either way, sign in on Unseen's setup.
        notify(
          <>
            Link Stremio or Nuvio first: your subscription goes on that account.{" "}
            <a href={unseenUrl("/configure")} className="text-foreground underline underline-offset-2 hover:text-muted">
              Sign in
            </a>
            .
          </>,
          "info",
        );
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
 * One subscription for both sites: each site lists its own features first, then the other's.
 * `site="unseen"`: the checkout is for the account signed in to
 * Unseen, as on Unseen's setup (no Letterboxd sign-in).
 */
export default function SupporterOffer({ site = "stremboxd" }: { site?: Site }) {
  const content = supporterOfferContent(site);
  // A group's name takes its own height; its rows share the rest.
  const comparisonRows = content.groups.map((group) => `auto repeat(${group.rows.length}, minmax(0, 1fr))`).join(" ");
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

  const { opening, founderGone, subscribe, loginDialog } = useSupporterCheckout(
    showToast,
    undefined,
    site === "unseen" ? { session: "unseen" } : {},
  );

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
    // One-screen pane: header, then the comparison and the offers sharing the screen height.
    <div className="grid flex-1 gap-8 lg:grid-rows-[auto_minmax(0,2fr)_minmax(150px,1fr)] lg:gap-10">
      <div>
        <h2 className="text-[28px] font-medium leading-[1.08] tracking-[-0.035em] sm:text-[40px]">
          Support <span translate="no">Stremboxd</span> and <span translate="no">Unseen</span>.
        </h2>
        <p className="mt-3 text-[16px] leading-relaxed text-muted md:whitespace-nowrap">{content.lead}</p>
      </div>

      <div className="flex min-h-0 flex-col">
        <h3 className="sr-only">Free compared to Supporter</h3>
        <div
          className="hidden grid-cols-3 gap-x-12 border-b border-line pb-3 font-mono text-[12px] text-dim sm:grid"
          aria-hidden="true"
        >
          <span>Feature</span>
          <span>Free</span>
          <span className="text-foreground">Supporter</span>
        </div>
        {/* Grouped by product: each group's name, then one row per feature, the rows sharing the pane's height on large screens. */}
        <ul
          className="grid flex-1 lg:grid-rows-(--comparison-rows)"
          style={{ "--comparison-rows": comparisonRows } as CSSProperties}
        >
          {content.groups.map((group) => (
            <Fragment key={group.product}>
              <li className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line pb-2 pt-5 lg:pt-4">
                <h4 className="font-mono text-[12px] uppercase tracking-[0.04em] text-foreground">
                  {group.linksTo ? (
                    <a href={siteUrl(group.linksTo, "/")} className="underline decoration-dim underline-offset-4 transition-colors hover:decoration-foreground">
                      <span translate="no">{group.name}</span>
                    </a>
                  ) : (
                    <span translate="no">{group.name}</span>
                  )}
                </h4>
                {group.chip && (
                  <span className="rounded-full border border-line px-2 py-0.5 font-mono text-[11px] text-foreground">{group.chip}</span>
                )}
                {group.subline && <p className="basis-full text-[13px] text-dim sm:ml-2 sm:basis-auto">{group.subline}</p>}
              </li>
              {group.rows.map((row) => (
                <li
                  key={row.feature}
                  className="grid grid-cols-1 gap-1 border-b border-line py-3 sm:grid-cols-3 sm:items-center sm:gap-x-12 sm:py-4 lg:py-0"
                >
                  <InfoBubble info={row.info} onOpen={showInfo}>
                    <h5 className="text-[16px] lg:text-[18px]">{row.feature}</h5>
                  </InfoBubble>
                  {/* Phones show only what Supporter adds, but where the free side is a reason to start. */}
                  <p className={`text-[14px] text-dim lg:text-[16px] ${group.freeOnPhones ? "" : "hidden sm:block"}`}>{row.free}</p>
                  <p className={`text-[14px] lg:text-[16px] ${group.freeOnPhones ? "text-foreground" : "text-muted sm:text-foreground"}`}>{row.supporter}</p>
                </li>
              ))}
            </Fragment>
          ))}
        </ul>
        {content.footnote && <p className="mt-3 text-[14px] text-dim">{content.footnote}</p>}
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
      className={`flex min-w-0 flex-col justify-center gap-5 p-5 sm:p-6 ${stacked ? "" : "lg:flex-row lg:items-center lg:justify-between lg:p-8"} ${divider ? "border-b border-line sm:border-b-0 sm:border-r" : ""}`}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <h3 className="text-[18px] font-medium tracking-[-0.02em] lg:text-[24px]">{name}</h3>
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-[24px] font-medium leading-none tracking-[-0.04em] tabular-nums lg:text-[28px]">{price}</span>
          <span className="text-[14px] text-dim">{period}</span>
        </p>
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
