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

/** What Unseen adds on top of Stremboxd (PRD esp4ce/unseen-core#1: Hide, Arrange, Badges & ratings). */
const FEATURES = [
  { title: "Hide what you have seen", text: "In every catalog of every addon, Cinemeta included", supporter: false },
  { title: "Letterboxd ratings on every catalog", text: "The average rating on each poster, whatever the addon", supporter: true },
  { title: "Arrange your home", text: "Order, rename and hide rows, free for everyone", supporter: false },
] as const;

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
      <div className="animate-fade-in grid items-center gap-10 py-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:gap-16">
        <div>
          <p className="font-mono text-[12px] text-dim">
            <span translate="no">Unseen</span> by <span translate="no">Stremboxd</span>
          </p>
          <h1 className="mt-3 text-[36px] font-medium leading-[1.02] tracking-[-0.04em] sm:text-[48px] lg:text-[60px]">
            Hide what
            <br />
            you have seen.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted sm:text-[18px]">
            A plus of <span translate="no">Stremboxd</span> for every addon you have, not only ours.
          </p>

          <ol className="ml-2 mt-8 border-l border-line-strong lg:ml-4">
            {FEATURES.map((feature) => (
              <li key={feature.title} className="relative py-3.5 pl-8 lg:py-4 lg:pl-10">
                <span aria-hidden="true" className="absolute -left-[5px] top-[24px] h-[9px] w-[9px] rounded-full bg-foreground lg:top-[28px]" />
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[18px] font-medium leading-snug lg:text-[20px]">
                  {feature.title}
                  {feature.supporter && (
                    <span className="rounded-control bg-raised px-2.5 py-1 font-mono text-[12px] font-normal text-muted">Supporter</span>
                  )}
                </p>
                <p className="mt-0.5 text-[16px] text-dim">{feature.text}</p>
              </li>
            ))}
          </ol>
        </div>

        <div className="w-full lg:max-w-[520px] lg:justify-self-end">
          <div className="surface p-5 sm:p-8">
            <h2 className="text-[24px] font-medium tracking-[-0.03em]">Link your Stremio.</h2>
            <p className="mt-1 text-[14px] text-dim">Free. Nothing changes in Stremio until you apply.</p>

            <div className="mt-6">
              {step === "linking" && code ? (
                <StremioLinkCodePanel code={code} onCancel={() => abortRef.current?.abort()} framed={false} />
              ) : (
                <div className="grid gap-6">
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

            <div className="mt-6 grid gap-2 border-t border-line pt-5">
              <p className="font-mono text-[12px] text-dim">What we keep</p>
              <p className="text-[14px] text-muted">{STORED_NOTE}</p>
            </div>
          </div>
        </div>
      </div>
    </Frame>
  );
}
