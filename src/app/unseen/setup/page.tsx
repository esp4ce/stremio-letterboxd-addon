"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import SiteHeader from "../../components/SiteHeader";
import Footer from "../../components/Footer";
import { StremioLinkCodePanel } from "../../components/StremioLinkCodePanel";
import { NuvioLinkCodePanel } from "../../components/NuvioLinkCodePanel";
import { ConfigureSteps } from "../../configure/components/ConfigureSteps";
import { HideSeenStep } from "./HideSeenStep";
import { AccountPanel, LetterboxdSignIn } from "./AccountPanel";
import { ToastStack, useToasts } from "../../components/Toasts";
import { SITE_URL } from "../../../lib/seo";
import {
  requestNuvioLinkCode,
  requestStremioLinkCode,
  waitForNuvioLink,
  waitForStremioLink,
  type UnseenLinkCode,
  type UnseenNuvioCode,
} from "../../../lib/unseen-link";
import {
  accountErrorMessage,
  readStremboxdLetterboxd,
  readUnseenSession,
  signOutOfUnseen,
  UnseenAccountError,
  type UnseenSession,
} from "../../../lib/unseen-session";

/** Unseen's setup, as on /unseen/setup: link, choose catalogs, settings, apply. */
const UNSEEN_STEPS = ["Link", "Choose catalogs", "Settings", "Apply"] as const;

/** What Unseen adds on top of Stremboxd (PRD esp4ce/unseen-core#1: Hide, Arrange, Badges & ratings). */
const FEATURES = [
  { title: "Hide what you have seen", text: "In every catalog of every addon" },
  { title: "Letterboxd ratings on every catalog", text: "The average rating on each poster, whatever the addon" },
  { title: "Arrange your home", text: "Order, rename and hide rows, free for everyone" },
] as const;

type Platform = "Stremio" | "Nuvio";
type Step = "restoring" | "idle" | Platform;
type PendingCode = { platform: "Stremio"; code: UnseenLinkCode } | { platform: "Nuvio"; code: UnseenNuvioCode };

/** Same frame as /configure: header, step progress, a centred column, the shared footer. */
function Frame({ children, step }: { children: ReactNode; step: number }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />
      <ConfigureSteps current={step} steps={UNSEEN_STEPS} />
      <main id="main" className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col justify-center px-4 sm:px-6 lg:px-8">
        {children}
      </main>
      <Footer />
    </div>
  );
}

const NOTICE_MS = 6000;

const hasIdentity = (session: UnseenSession | null, provider: "stremio" | "nuvio") =>
  Boolean(session?.identities.some((identity) => identity.provider === provider));

/**
 * Unseen setup, step 1: link Stremio or Nuvio, or sign in with Letterboxd. Linking creates the
 * member's Stremboxd Account (or signs them back in to it, or joins the account already signed in).
 * The session is an httpOnly cookie, as long-lived as a Stremboxd session: a reload restores it.
 */
export default function UnseenSetup() {
  const [step, setStep] = useState<Step>("restoring");
  const [pending, setPending] = useState<PendingCode | null>(null);
  const [session, setSession] = useState<UnseenSession | null>(null);
  /** The token the last link returned, for browsers that keep no cookie; null relies on the cookie. */
  const [token, setToken] = useState<string | null>(null);
  const [stremboxdUsername, setStremboxdUsername] = useState<string | null>(null);
  const { toasts, show: showToast, dismiss: dismissToast } = useToasts();
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  // A reload signs the member back in: no need to link again.
  useEffect(() => {
    let cancelled = false;
    Promise.all([readUnseenSession().catch(() => null), readStremboxdLetterboxd()]).then(([restored, username]) => {
      if (cancelled) return;
      setSession(restored);
      setStremboxdUsername(username);
      setStep("idle");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const notify = (message: string, tone: "error" | "success") => showToast(message, tone, NOTICE_MS);

  const link = async (platform: Platform) => {
    setStep(platform);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      if (platform === "Stremio") {
        const code = await requestStremioLinkCode();
        setPending({ platform, code });
        setToken(await waitForStremioLink(code.ticket, controller.signal));
      } else {
        const code = await requestNuvioLinkCode();
        setPending({ platform, code });
        setToken(await waitForNuvioLink(code.ticket, controller.signal, { intervalMs: code.pollIntervalMs }));
      }
      // Linking may have joined or merged accounts: the session says which identities are linked now.
      setSession((await readUnseenSession().catch(() => null)) ?? { identities: [{ provider: platform === "Stremio" ? "stremio" : "nuvio" }], supporter: false });
    } catch (error) {
      // A cancel is a deliberate abort, not a failure worth an error message.
      if (!controller.signal.aborted) {
        const reason = error instanceof UnseenAccountError ? accountErrorMessage(error.code) : null;
        notify(reason ?? "Linking failed or timed out. Request a new code and try again.", "error");
      }
    } finally {
      setStep("idle");
      setPending(null);
      abortRef.current = null;
    }
  };

  const cancel = () => abortRef.current?.abort();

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

  if (step === "restoring") {
    return (
      <Frame step={1}>
        <p className="py-10 text-center text-[16px] text-muted" role="status">
          Loading…
        </p>
      </Frame>
    );
  }

  const accountPanel = session && (
    <AccountPanel session={session} stremboxdUsername={stremboxdUsername} onSession={onSession} onSignOut={() => void signOut()} notify={notify} />
  );

  if (session && hasIdentity(session, "stremio")) {
    return (
      <Frame step={2}>
        {accountPanel}
        <HideSeenStep token={token} />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </Frame>
    );
  }

  if (session && hasIdentity(session, "nuvio") && !pending && step === "idle") {
    return (
      <Frame step={1}>
        <div className="mx-auto w-full max-w-[640px] py-6">
          <div className="validate-mark mx-auto flex h-20 w-20 items-center justify-center" role="img" aria-label="Done">
            <svg className="h-20 w-20 text-foreground" viewBox="0 0 64 64" fill="none" aria-hidden="true">
              <circle className="validate-ring" cx="32" cy="32" r="28" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" transform="rotate(-90 32 32)" />
              <path className="validate-check" d="M20 33l8 8 16-17" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <h1 className="mt-6 text-center text-[28px] font-medium leading-[1.08] tracking-[-0.035em] sm:text-[48px]">
            Nuvio is linked.
          </h1>
          <p className="mt-4 text-center text-[18px] text-muted" role="status">
            Your Stremboxd account is ready.
          </p>
          <p className="mt-8 text-center">
            {/* Unseen has its own address: Stremboxd's pages are on the main site. */}
            <a href={SITE_URL} className="link-quiet py-2 text-[14px]">
              Back to Stremboxd
            </a>
          </p>
        </div>
        {accountPanel}
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </Frame>
    );
  }

  return (
    <Frame step={1}>
      <div className="animate-fade-in grid flex-1 items-center gap-10 py-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:gap-14 lg:py-8">
        <div>
          <p className="font-mono text-[12px] text-dim">
            <span translate="no">Unseen</span> by <span translate="no">Stremboxd</span>
          </p>
          <h1 className="mt-3 text-[36px] font-medium leading-[1.02] tracking-[-0.04em] sm:text-[48px] lg:text-[68px]">
            Hide what
            <br />
            you have seen.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted sm:whitespace-nowrap sm:text-[18px]">
            A plus of <span translate="no">Stremboxd</span> for every addon you have, not only ours.
          </p>

          <div className="mt-7">
            {pending ? (
              <div className="max-w-[520px]">
                {pending.platform === "Stremio" ? (
                  <StremioLinkCodePanel code={pending.code} onCancel={cancel} />
                ) : (
                  <NuvioLinkCodePanel code={pending.code} onCancel={cancel} />
                )}
              </div>
            ) : (
              <>
                <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:gap-3">
                  <button type="button" onClick={() => link("Stremio")} disabled={step !== "idle"} className="btn btn-primary w-full sm:w-auto">
                    {step === "Stremio" ? "Getting a code…" : "Link Stremio"}
                  </button>
                  <button type="button" onClick={() => link("Nuvio")} disabled={step !== "idle"} className="btn btn-primary w-full sm:w-auto">
                    {step === "Nuvio" ? "Getting a code…" : "Link Nuvio"}
                  </button>
                  <a href={`${SITE_URL}/#supporter`} className="link-quiet py-2 text-sm">
                    See what Supporter adds
                  </a>
                </div>
                {!session && (
                  <div className="mt-6">
                    <p className="mb-3 text-[14px] text-dim">Already on Stremboxd?</p>
                    <LetterboxdSignIn stremboxdUsername={stremboxdUsername} linking={false} onSession={onSession} notify={notify} />
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        <ol className="ml-2 border-l border-line-strong lg:ml-4">
          {FEATURES.map((feature) => (
            <li key={feature.title} className="relative py-4 pl-8 lg:py-5 lg:pl-10">
              <span aria-hidden="true" className="absolute -left-[5px] top-[27px] h-[9px] w-[9px] rounded-full bg-foreground lg:top-[33px]" />
              <p className="text-[18px] font-medium leading-snug lg:text-[24px]">
                {feature.title}
              </p>
              <p className="mt-0.5 text-[16px] text-dim lg:text-[18px]">{feature.text}</p>
            </li>
          ))}
        </ol>
      </div>
      {accountPanel}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </Frame>
  );
}
