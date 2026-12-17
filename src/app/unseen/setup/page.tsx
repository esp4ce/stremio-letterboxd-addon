"use client";

import { useEffect, useState, type ReactNode } from "react";
import SiteHeader from "../../components/SiteHeader";
import Footer from "../../components/Footer";
import { PendingLinkCodePanel, usePlatformLink, type LinkPlatform } from "../../components/usePlatformLink";
import { ConfigureSteps } from "../../configure/components/ConfigureSteps";
import { HideSeenStep } from "./HideSeenStep";
import { UnseenIntro } from "../UnseenIntro";
import { AccountPanel, LetterboxdSignIn, letterboxdOf } from "./AccountPanel";
import { ToastStack, useToasts } from "../../components/Toasts";
import { stremboxdUrl } from "../../../lib/sites";
import { readStremboxdLetterboxd, readUnseenSession, signOutOfUnseen, type UnseenSession } from "../../../lib/unseen-session";

/** Unseen's setup, at /configure on Unseen's address: link, choose catalogs, settings, apply. */
const UNSEEN_STEPS = ["Link", "Choose catalogs", "Settings", "Apply"] as const;

/** Same frame as /configure: header, step progress, a centred column, the shared footer. */
function Frame({ children, step }: { children: ReactNode; step: number }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader site="unseen" />
      <ConfigureSteps current={step} steps={UNSEEN_STEPS} />
      <main id="main" className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col justify-center px-4 sm:px-6 lg:px-8">
        {children}
      </main>
      <Footer site="unseen" />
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
  const [restoring, setRestoring] = useState(true);
  const [session, setSession] = useState<UnseenSession | null>(null);
  /** The token the last link returned, for browsers that keep no cookie; null relies on the cookie. */
  const [token, setToken] = useState<string | null>(null);
  const [stremboxdUsername, setStremboxdUsername] = useState<string | null>(null);
  const { toasts, show: showToast, dismiss: dismissToast } = useToasts();

  // A reload signs the member back in: no need to link again.
  useEffect(() => {
    let cancelled = false;
    Promise.all([readUnseenSession().catch(() => null), readStremboxdLetterboxd()]).then(([restored, username]) => {
      if (cancelled) return;
      setSession(restored);
      setStremboxdUsername(username);
      setRestoring(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const notify = (message: string, tone: "error" | "success") => showToast(message, tone, NOTICE_MS);
  const { linking, pending, link: linkPlatform, cancel } = usePlatformLink({ onFailed: (message) => notify(message, "error") });

  const link = async (platform: LinkPlatform) => {
    const linkedToken = await linkPlatform(platform);
    if (!linkedToken) return;
    setToken(linkedToken);
    // Linking may have joined or merged accounts: the session says which identities are linked now.
    setSession((await readUnseenSession().catch(() => null)) ?? { identities: [{ provider: platform === "Stremio" ? "stremio" : "nuvio" }], supporter: false });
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

  if (restoring) {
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
        <HideSeenStep token={token} letterboxd={{ linked: letterboxdOf(session) !== null, supporter: session.supporter }} />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </Frame>
    );
  }

  if (session && hasIdentity(session, "nuvio") && !pending && !linking) {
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
            <a href={stremboxdUrl("/")} className="link-quiet py-2 text-[14px]">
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
      <UnseenIntro>
        {pending ? (
          <div className="max-w-[520px]">
            <PendingLinkCodePanel pending={pending} onCancel={cancel} />
          </div>
        ) : (
          <>
            <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:gap-3">
              <button type="button" onClick={() => void link("Stremio")} disabled={linking !== null} className="btn btn-primary w-full sm:w-auto">
                {linking === "Stremio" ? "Getting a code…" : "Link Stremio"}
              </button>
              <button type="button" onClick={() => void link("Nuvio")} disabled={linking !== null} className="btn btn-primary w-full sm:w-auto">
                {linking === "Nuvio" ? "Getting a code…" : "Link Nuvio"}
              </button>
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- Unseen's pages are served under another app path: full page loads, as everywhere on Unseen's address */}
              <a href="/#supporter" className="link-quiet py-2 text-sm">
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
      </UnseenIntro>
      {accountPanel}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </Frame>
  );
}
