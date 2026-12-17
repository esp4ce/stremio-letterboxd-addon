"use client";

import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import SiteHeader from "../../components/SiteHeader";
import Footer from "../../components/Footer";
import { PendingLinkCodePanel, usePlatformLink, type LinkPlatform } from "../../components/usePlatformLink";
import { ConfigureSteps } from "../../configure/components/ConfigureSteps";
import { ConfigureShell, ConfigureSummary } from "../../configure/components/ConfigureShell";
import { CheckoutPending } from "../../configure/components/CheckoutPending";
import { ToastStack, useToasts, type ToastItem } from "../../components/Toasts";
import { AccountPanel, LetterboxdSignIn, letterboxdOf } from "./AccountPanel";
import { StremioTab } from "./StremioTab";
import { NuvioTab } from "./NuvioTab";
import { SeenSetSettingsPanel } from "./SeenSetSettingsPanel";
import { AddonWatchPanel } from "./AddonWatchPanel";
import { BackupsPanel, type BackupsSource } from "./BackupsPanel";
import { useStremioArrangement } from "./useStremioArrangement";
import { useNuvioArrangement } from "./useNuvioArrangement";
import { settingsRefusalOf, useSettingsDraft } from "./useSettingsDraft";
import {
  confirmUnseenCheckout,
  readStremboxdLetterboxd,
  readUnseenSession,
  restoreUnseenSession,
  signOutOfUnseen,
  waitForSupporter,
  type UnseenSession,
} from "../../../lib/unseen-session";
import {
  accountLabelOf,
  counted,
  linkedPlatforms,
  nuvioSummaryOf,
  platformOrFirst,
  stremioSummaryOf,
  tabOrFirst,
  unseenTabsOf,
  type UnseenPlatform,
  type UnseenTab,
} from "../../../lib/unseen-configure";
import { listNuvioBackups, restoreNuvio, undoNuvioWrite } from "../../../lib/unseen-nuvio";
import { clearPurchasedOffer, readPurchasedOffer } from "../../../lib/supporter-storage";
import type { CheckoutOffer } from "../../../lib/billing";

/** Unseen's setup, at /configure on Unseen's address: link, choose, apply. */
const UNSEEN_STEPS = ["Link", "Choose", "Apply"] as const;

/** How long a toast stays: messages, and fine print behind an "i". */
const NOTICE_MS = 6000;
const INFO_MS = 8000;

/** How long a checkout's return waits for supporter access, as Stremboxd's /configure. */
const CHECKOUT_DEADLINE_MS: Record<CheckoutOffer, number> = { supporter: 20_000, founder: 60_000 };

const NUVIO_BACKUPS: BackupsSource = { list: listNuvioBackups, undo: undoNuvioWrite, restore: restoreNuvio };

const PLATFORM_NAMES: Record<UnseenPlatform, LinkPlatform> = { stremio: "Stremio", nuvio: "Nuvio" };

const welcome = (offer: CheckoutOffer) =>
  `${offer === "founder" ? "You’re a Founder." : "You’re a Supporter."} Thank you! Every catalog you tick hides what you have seen within a few minutes.`;

/** The frame of the screens before the tabs, as Stremboxd's /configure: header, step progress, a centred column, the footer. */
function Frame({ children, step, width = "max-w-[1600px]" }: { children: ReactNode; step?: number; width?: string }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader site="unseen" />
      {step && <ConfigureSteps current={step} steps={UNSEEN_STEPS} />}
      <main id="main" className={`mx-auto flex w-full ${width} flex-1 flex-col justify-center px-4 py-6 sm:px-6 lg:px-8`}>
        {children}
      </main>
      <Footer site="unseen" />
    </div>
  );
}

function Loading() {
  return (
    <Frame step={1}>
      <p className="py-10 text-center text-[16px] text-muted" role="status">
        Loading…
      </p>
    </Frame>
  );
}

export default function UnseenSetup() {
  return (
    // useSearchParams() needs a Suspense boundary for the static shell; the read never suspends at runtime.
    <Suspense fallback={<Loading />}>
      <UnseenConfigure />
    </Suspense>
  );
}

/** Stremio or Nuvio, when the member has both: which one the Addons and Backups tabs show. */
function PlatformSwitch({ platforms, current, onChange }: { platforms: UnseenPlatform[]; current: UnseenPlatform; onChange: (p: UnseenPlatform) => void }) {
  if (platforms.length < 2) return null;
  return (
    <div role="group" aria-label="Platform" className="mb-6 inline-flex gap-0.5 rounded-card border border-line p-1">
      {platforms.map((platform) => (
        <button
          key={platform}
          type="button"
          onClick={() => onChange(platform)}
          aria-pressed={current === platform}
          className={`rounded-control px-3 py-1.5 text-[14px] transition-colors ${current === platform ? "bg-raised text-foreground" : "text-muted hover:text-foreground"}`}
        >
          {PLATFORM_NAMES[platform]}
        </button>
      ))}
    </div>
  );
}

/**
 * Unseen's /configure, built as Stremboxd's: first the way in (link Stremio or Nuvio, or sign in
 * with Letterboxd), then the member's configuration in tabs: Addons (Arrangement and Hide seen),
 * Settings (Seen Set, addon watch), Accounts and Backups. A side panel sums up the draft and
 * its Apply. The session is an httpOnly cookie: a reload restores it, and a backend that is busy
 * or unreachable for a moment never signs the member out. Back from a checkout
 * (?checkout=success), it waits for supporter access first.
 */
function UnseenConfigure() {
  const searchParams = useSearchParams();
  /** Back from a checkout: where its confirmation stands; null once settled or when there was none. */
  const [checkout, setCheckout] = useState<"confirming" | "slow" | "needs-login" | null>(
    searchParams.get("checkout") === "success" ? "confirming" : null,
  );
  const [restore, setRestore] = useState<"loading" | "unavailable" | "done">("loading");
  const [attempt, setAttempt] = useState(0);
  const [session, setSession] = useState<UnseenSession | null>(null);
  /** The token the last link returned, for browsers that keep no cookie; null relies on the cookie. */
  const [token, setToken] = useState<string | null>(null);
  const [stremboxdUsername, setStremboxdUsername] = useState<string | null>(null);
  const [tab, setTab] = useState<UnseenTab>("addons");
  const [pickedPlatform, setPickedPlatform] = useState<UnseenPlatform | null>(null);
  const [linkChoice, setLinkChoice] = useState<LinkPlatform>("Stremio");
  const { toasts, show: showToast, dismiss: dismissToast } = useToasts();
  const notify = useCallback((message: ReactNode, tone: ToastItem["tone"], durationMs = NOTICE_MS) => showToast(message, tone, durationMs), [showToast]);
  const showInfo = (info: string) => showToast(info, "upsell", INFO_MS);

  const platforms = linkedPlatforms(session);
  const stremio = useStremioArrangement(token, platforms.includes("stremio"), notify);
  const nuvio = useNuvioArrangement(token, platforms.includes("nuvio"), notify);
  const settings = useSettingsDraft(token, platforms.includes("stremio"));

  // A reload signs the member back in; back from a checkout, it then waits for supporter access.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [restored, username] = await Promise.all([restoreUnseenSession(), readStremboxdLetterboxd()]);
      if (cancelled) return;
      setStremboxdUsername(username);
      if (restored.status === "unavailable") {
        // "Try again" runs this again, the checkout's confirmation included while it is in the address.
        setCheckout(null);
        setRestore("unavailable");
        return;
      }
      setSession(restored.status === "signed-in" ? restored.session : null);
      setRestore("done");
      if (searchParams.get("checkout") !== "success") return;

      // Peeked, not consumed: a reload mid-wait must still know the offer.
      const offer = readPurchasedOffer() ?? "supporter";
      const confirmation = await confirmUnseenCheckout({ timeoutMs: CHECKOUT_DEADLINE_MS[offer] });
      if (cancelled) return;
      if (confirmation.status === "confirmed") {
        setSession(confirmation.session);
        clearPurchasedOffer();
        // A reload must not wait again.
        window.history.replaceState(null, "", window.location.pathname);
        setCheckout(null);
        notify(welcome(offer), "success", INFO_MS);
      } else if (confirmation.status === "signed-out") {
        setSession(null);
        setCheckout("needs-login");
      } else if (offer === "founder") {
        // Paid, grant still on its way: said calmly rather than an unpaid-looking page.
        setCheckout("slow");
      } else {
        setCheckout(null);
        notify("Payment received. Supporter access can take a minute to show up: reload this page in a little while.", "upsell", INFO_MS);
      }
    })();
    return () => {
      cancelled = true;
    };
    // `attempt` re-runs it from "Try again"; the search params are read once, as on Stremboxd's /configure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const { linking, pending, link: linkPlatform, cancel } = usePlatformLink({ onFailed: (message) => notify(message, "error") });

  const link = async (platform: LinkPlatform) => {
    const linkedToken = await linkPlatform(platform);
    if (!linkedToken) return;
    setToken(linkedToken);
    // Linking may have joined or merged accounts: the session says which identities are linked now.
    const fallback: UnseenSession = { identities: [{ provider: platform === "Stremio" ? "stremio" : "nuvio" }], supporter: false };
    setSession((await readUnseenSession().catch(() => null)) ?? fallback);
    setPickedPlatform(platform === "Stremio" ? "stremio" : "nuvio");
  };

  const signOut = async () => {
    try {
      await signOutOfUnseen();
      setSession(null);
      setToken(null);
    } catch {
      notify("Signing out failed. Try again in a moment.", "error");
    }
  };

  /** A sign-in or link through Letterboxd: the session may now be another account's (merge). */
  const onSession = (next: UnseenSession) => {
    setSession(next);
    setToken(null);
  };

  /** A purchase made from the offer in the Addons tab, without leaving the page. */
  const onPurchased = (offer: CheckoutOffer) => {
    clearPurchasedOffer();
    notify(welcome(offer), "success", INFO_MS);
    stremio.purchased();
    nuvio.purchased();
    // Asks billing again until Polar shows the purchase, so the relay sees it at its next check.
    void waitForSupporter().finally(async () => {
      const fresh = await readUnseenSession().catch(() => null);
      if (fresh) setSession(fresh);
      stremio.reload();
      nuvio.reload();
    });
  };

  if (checkout === "confirming" || checkout === "slow" || checkout === "needs-login") {
    return (
      <Frame width="max-w-md">
        <CheckoutPending state={checkout} thanks="Thanks for supporting Stremboxd and Unseen." onContinue={() => setCheckout(null)} />
      </Frame>
    );
  }

  if (restore === "loading") return <Loading />;

  if (restore === "unavailable") {
    return (
      <Frame step={1} width="max-w-md">
        <div className="text-center" role="alert">
          <h1 className="text-[28px] font-medium tracking-[-0.03em]">Unseen can&apos;t be reached right now.</h1>
          <p className="mt-3 text-sm leading-relaxed text-dim">Nothing was changed. Try again in a moment.</p>
          <button
            type="button"
            onClick={() => {
              setRestore("loading");
              setAttempt((n) => n + 1);
            }}
            className="btn btn-primary mt-6 w-full"
          >
            Try again
          </button>
        </div>
      </Frame>
    );
  }

  // Signed out, or signed in with Letterboxd only: the way in, as Stremboxd's "Connect your Letterboxd."
  if (!session || platforms.length === 0) {
    return (
      <Frame step={1}>
        <div className="animate-fade-in mx-auto w-full max-w-[640px]">
          <h1 className="text-center text-[28px] font-medium leading-[1.08] tracking-[-0.035em] sm:text-[40px]">Connect Stremio or Nuvio.</h1>
          {session && (
            <p className="mt-3 text-center text-[16px] text-muted">
              Signed in as {accountLabelOf(session)}. Link the platform whose addons Unseen should arrange.
            </p>
          )}

          <div className="surface mt-8 p-5 sm:p-8">
            {pending ? (
              <PendingLinkCodePanel pending={pending} onCancel={cancel} />
            ) : (
              <div className="grid gap-6">
                <div role="group" aria-label="Platform" className="grid gap-3 sm:grid-cols-2">
                  {(
                    [
                      { platform: "Stremio", text: "Hide what you have seen, arrange your addons." },
                      { platform: "Nuvio", text: "Hide what you have seen, arrange your addons and home rows." },
                    ] as const
                  ).map((choice) => (
                    <button
                      key={choice.platform}
                      type="button"
                      aria-pressed={linkChoice === choice.platform}
                      onClick={() => setLinkChoice(choice.platform)}
                      className={`grid content-start gap-1 rounded-card border p-4 text-left transition-colors ${
                        linkChoice === choice.platform ? "border-foreground bg-raised" : "border-line hover:border-line-strong"
                      }`}
                    >
                      <span className="text-[16px] font-medium">{choice.platform}</span>
                      <span className="text-[14px] text-dim">{choice.text}</span>
                    </button>
                  ))}
                </div>
                <button type="button" onClick={() => void link(linkChoice)} disabled={linking !== null} className="btn btn-primary w-full">
                  {linking ? "Getting a code…" : `Link ${linkChoice}`}
                </button>
              </div>
            )}
          </div>

          {!session && !pending && (
            <div className="mt-8 border-t border-line pt-6">
              <p className="mb-3 text-[14px] text-dim">Already on Stremboxd?</p>
              <LetterboxdSignIn stremboxdUsername={stremboxdUsername} linking={false} onSession={onSession} notify={notify} />
            </div>
          )}
          {session && (
            <p className="mt-5 text-center text-[14px]">
              <button type="button" onClick={() => void signOut()} className="link-quiet py-1">
                Sign out
              </button>
            </p>
          )}
          <p className="mt-5 text-center text-[14px]">
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- Unseen's pages are served under another app path: full page loads, as everywhere on Unseen's address */}
            <a href="/#supporter" className="link-quiet py-1">
              See what Supporter adds
            </a>
          </p>
        </div>
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </Frame>
    );
  }

  const tabs = unseenTabsOf(platforms);
  const current = tabOrFirst(tab, tabs);
  const platform = platformOrFirst(pickedPlatform, platforms) ?? "stremio";
  const arrangement = platform === "stremio" ? stremio : nuvio;
  const relink = () => void link("Nuvio");

  const summary =
    platform === "stremio"
      ? (() => {
          const s = stremioSummaryOf(stremio.state, stremio.allowance);
          return {
            rows: [
              { label: "Platform", value: "Stremio" },
              {
                label: "Plan",
                value: s.allowance ? <span className={stremio.overAllowance ? "text-amber-400" : undefined}>{`${s.allowance.used}/${s.allowance.free} free`}</span> : "Supporter",
                numeric: true,
              },
              { label: "Hide seen", value: counted(s.filtered, "catalog"), numeric: true },
              ...(s.paused > 0 ? [{ label: "Paused", value: counted(s.paused, "catalog"), numeric: true }] : []),
              { label: "Hidden from home", value: counted(s.hidden, "row"), numeric: true },
            ],
            order: s.order,
          };
        })()
      : (() => {
          const s = nuvioSummaryOf(nuvio.state, nuvio.allowance);
          return {
            rows: [
              { label: "Platform", value: "Nuvio" },
              {
                label: "Plan",
                value: s.allowance ? <span className={nuvio.overAllowance ? "text-amber-400" : undefined}>{`${s.allowance.used}/${s.allowance.free} free`}</span> : "Supporter",
                numeric: true,
              },
              { label: "Hide seen", value: counted(s.filtered, "catalog"), numeric: true },
              ...(s.paused > 0 ? [{ label: "Paused", value: counted(s.paused, "catalog"), numeric: true }] : []),
              { label: "Hidden from home", value: counted(s.hidden, "row"), numeric: true },
            ],
            order: s.order,
          };
        })();
  const ready = arrangement.phase === "ready" || arrangement.phase === "applying";
  const applying = arrangement.phase === "applying" || settings.saving;

  /**
   * Apply: the Settings tab's changes first, then the addons; a refused setting writes nothing.
   * When only settings changed, the addons are not written again.
   */
  const apply = async () => {
    if (arrangement.phase !== "ready" || settings.saving) return;
    if (settings.changed) {
      try {
        await settings.save();
      } catch (error) {
        notify(settingsRefusalOf(error), "error");
        return;
      }
      if (!arrangement.changed) {
        notify("Saved. Your catalogs follow within a minute.", "success");
        return;
      }
    }
    await arrangement.apply();
  };

  return (
    <>
      <ConfigureShell
        site="unseen"
        header={<span className="hidden max-w-[40vw] truncate text-[14px] text-dim sm:inline">{accountLabelOf(session)}</span>}
        steps={UNSEEN_STEPS}
        sections={tabs}
        current={current}
        onSection={setTab}
        aside={
          <>
            <ConfigureSummary
              title="Your addons"
              rows={[
                ...(ready ? summary.rows : summary.rows.slice(0, 1)),
                ...(settings.changed ? [{ label: "Settings", value: <span className="text-amber-400">Changed</span> }] : []),
              ]}
              listTitle={`In ${PLATFORM_NAMES[platform]}, in this order`}
              list={ready ? summary.order.map((name, index) => ({ key: `${index}:${name}`, name })) : []}
            />
            <button type="button" onClick={() => void apply()} disabled={arrangement.phase !== "ready" || settings.saving} className="btn btn-primary w-full">
              {applying ? "Applying…" : "Apply"}
            </button>
          </>
        }
      >
        {pending && (
          <div className="mb-6">
            <PendingLinkCodePanel pending={pending} onCancel={cancel} />
          </div>
        )}

        {current === "addons" && (
          <>
            <PlatformSwitch platforms={platforms} current={platform} onChange={setPickedPlatform} />
            {platform === "stremio" ? (
              <StremioTab arrangement={stremio} showInfo={showInfo} notify={(message, tone) => notify(message, tone)} onPurchased={onPurchased} />
            ) : (
              <NuvioTab arrangement={nuvio} showInfo={showInfo} onRelink={relink} notify={(message, tone) => notify(message, tone)} onPurchased={onPurchased} />
            )}
          </>
        )}

        {current === "settings" && (
          <div className="space-y-8">
            {settings.draft && (
              <SeenSetSettingsPanel
                settings={settings.draft.seenSet}
                letterboxd={{ linked: letterboxdOf(session) !== null, supporter: session.supporter }}
                onChange={(seenSet) => settings.draft && settings.edit({ ...settings.draft, seenSet })}
              />
            )}
            <AddonWatchPanel
              token={token}
              filterNewAddons={settings.draft?.filterNewAddons ?? null}
              onFilterNewAddons={(filterNewAddons) => settings.draft && settings.edit({ ...settings.draft, filterNewAddons })}
              refreshKey={stremio.writes + stremio.reloads}
              onChanged={stremio.written}
              notify={notify}
            />
          </div>
        )}

        {current === "accounts" && (
          <AccountPanel
            session={session}
            stremboxdUsername={stremboxdUsername}
            linking={linking}
            onLink={(p) => void link(p)}
            onSession={onSession}
            onSignOut={() => void signOut()}
            notify={notify}
          />
        )}

        {current === "backups" && (
          <>
            <PlatformSwitch platforms={platforms} current={platform} onChange={setPickedPlatform} />
            {platform === "stremio" ? (
              <BackupsPanel key="stremio" token={token} refreshKey={stremio.writes} onChanged={stremio.reload} notify={notify} />
            ) : (
              <BackupsPanel key="nuvio" token={token} refreshKey={nuvio.writes} onChanged={nuvio.reload} notify={notify} platform="Nuvio" source={NUVIO_BACKUPS} />
            )}
          </>
        )}
      </ConfigureShell>
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}
