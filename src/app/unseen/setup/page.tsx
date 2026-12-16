"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import SiteHeader from "../../components/SiteHeader";
import Footer from "../../components/Footer";
import TransitionLink from "../../components/TransitionLink";
import { StremioLinkCodePanel } from "../../components/StremioLinkCodePanel";
import { ConfigureSteps } from "../../configure/components/ConfigureSteps";
import { requestStremioLinkCode, waitForStremioLink, type UnseenLinkCode } from "../../../lib/unseen-link";

/** Unseen's setup, as on /unseen/setup: link, choose catalogs, settings, apply. */
const UNSEEN_STEPS = ["Link Stremio", "Choose catalogs", "Settings", "Apply"] as const;

const STORED_NOTE =
  "We keep your Stremio account id, and your Stremio key encrypted on the Unseen service only. Never your email or password.";

type Step = "idle" | "linking" | "linked";

/** Same frame as /configure: header, step progress, a centred column, the shared footer. */
function Frame({ children, step }: { children: ReactNode; step: number }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />
      <ConfigureSteps current={step} steps={UNSEEN_STEPS} />
      <main id="main" className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col justify-center px-4 py-6 sm:px-6 lg:px-8">
        {children}
      </main>
      <Footer />
    </div>
  );
}

/**
 * Unseen setup, step 1: link Stremio. Linking creates the member's Stremboxd
 * Account (or signs them back in to it). The session token stays in this page's
 * memory, like a Letterboxd sign-in without "Stay signed in".
 */
export default function UnseenSetup() {
  const [step, setStep] = useState<Step>("idle");
  const [code, setCode] = useState<UnseenLinkCode | null>(null);
  const [, setSession] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const linkStremio = async () => {
    setError(null);
    setStep("linking");
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const linkCode = await requestStremioLinkCode();
      setCode(linkCode);
      setSession(await waitForStremioLink(linkCode.ticket, controller.signal));
      setStep("linked");
    } catch {
      setStep("idle");
      // A cancel is a deliberate abort, not a failure worth an error message.
      if (!controller.signal.aborted) {
        setError("Linking failed or timed out. Request a new code and try again.");
      }
    } finally {
      setCode(null);
      abortRef.current = null;
    }
  };

  if (step === "linked") {
    return (
      <Frame step={1}>
        <div className="mx-auto w-full max-w-[640px]">
          <div className="validate-mark mx-auto flex h-20 w-20 items-center justify-center" role="img" aria-label="Done">
            <svg className="h-20 w-20 text-foreground" viewBox="0 0 64 64" fill="none" aria-hidden="true">
              <circle className="validate-ring" cx="32" cy="32" r="28" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" transform="rotate(-90 32 32)" />
              <path className="validate-check" d="M20 33l8 8 16-17" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <h1 className="mt-6 text-center text-[28px] font-medium leading-[1.08] tracking-[-0.035em] sm:text-[48px]">
            Stremio is linked.
          </h1>
          <p className="mt-4 text-center text-[18px] text-muted" role="status">
            Your Stremboxd account is ready.
          </p>
          <div className="surface mt-8 grid gap-4 p-5 sm:p-8">
            <p className="font-mono text-[12px] text-dim">What we keep</p>
            <p className="text-[16px] text-muted">{STORED_NOTE}</p>
          </div>
          <p className="mt-6 text-center">
            <TransitionLink href="/" className="link-quiet py-2 text-[14px]">
              Back to Stremboxd
            </TransitionLink>
          </p>
        </div>
      </Frame>
    );
  }

  return (
    <Frame step={1}>
      <div className="animate-fade-in mx-auto w-full max-w-[640px]">
        <h1 className="text-center text-[28px] font-medium leading-[1.08] tracking-[-0.035em] sm:text-[40px]">
          Link your Stremio.
        </h1>
        <p className="mt-3 text-center text-[16px] text-muted">
          Unseen hides what you have already seen, in every catalog of every addon.
        </p>

        <div className="surface mt-8 p-5 sm:p-8">
          {step === "linking" && code ? (
            <StremioLinkCodePanel code={code} onCancel={() => abortRef.current?.abort()} framed={false} />
          ) : (
            <div className="grid gap-6">
              <div className="grid gap-2">
                <p className="font-mono text-[12px] text-dim">What we keep</p>
                <p className="text-[14px] text-muted">{STORED_NOTE}</p>
              </div>
              <button type="button" onClick={linkStremio} disabled={step === "linking"} className="btn btn-primary w-full">
                {step === "linking" ? "Getting a code…" : "Link Stremio"}
              </button>
              {error && (
                <p className="text-center text-[14px] text-red-400" role="alert">
                  {error}
                </p>
              )}
            </div>
          )}
        </div>

        <p className="mt-6 text-center text-[14px] text-dim">
          Free. Your addons stay yours: nothing changes in Stremio until you apply.
        </p>
      </div>
    </Frame>
  );
}
