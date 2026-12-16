"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import SiteHeader from "../../components/SiteHeader";
import Footer from "../../components/Footer";
import { StremioLinkCodePanel } from "../../components/StremioLinkCodePanel";
import { NuvioLinkCodePanel } from "../../components/NuvioLinkCodePanel";
import { ConfigureSteps } from "../../configure/components/ConfigureSteps";
import { HideSeenStep } from "./HideSeenStep";
import { SITE_URL } from "../../../lib/seo";
import {
  requestNuvioLinkCode,
  requestStremioLinkCode,
  waitForNuvioLink,
  waitForStremioLink,
  type UnseenLinkCode,
  type UnseenNuvioCode,
} from "../../../lib/unseen-link";

/** Unseen's setup, as on /unseen/setup: link, choose catalogs, settings, apply. */
const UNSEEN_STEPS = ["Link", "Choose catalogs", "Settings", "Apply"] as const;

/** What Unseen adds on top of Stremboxd (PRD esp4ce/unseen-core#1: Hide, Arrange, Badges & ratings). */
const FEATURES = [
  { title: "Hide what you have seen", text: "In every catalog of every addon" },
  { title: "Letterboxd ratings on every catalog", text: "The average rating on each poster, whatever the addon" },
  { title: "Arrange your home", text: "Order, rename and hide rows, free for everyone" },
] as const;

type Platform = "Stremio" | "Nuvio";
type Step = "idle" | Platform | "linked";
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

/**
 * Unseen setup, step 1: link Stremio or Nuvio. Linking creates the member's Stremboxd
 * Account (or signs them back in to it). The session token stays in this page's
 * memory, like a Letterboxd sign-in without "Stay signed in".
 */
export default function UnseenSetup() {
  const [step, setStep] = useState<Step>("idle");
  const [pending, setPending] = useState<PendingCode | null>(null);
  const [linked, setLinked] = useState<Platform | null>(null);
  const [session, setSession] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const link = async (platform: Platform) => {
    setError(null);
    setStep(platform);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      if (platform === "Stremio") {
        const code = await requestStremioLinkCode();
        setPending({ platform, code });
        setSession(await waitForStremioLink(code.ticket, controller.signal));
      } else {
        const code = await requestNuvioLinkCode();
        setPending({ platform, code });
        setSession(await waitForNuvioLink(code.ticket, controller.signal, { intervalMs: code.pollIntervalMs }));
      }
      setLinked(platform);
      setStep("linked");
    } catch {
      setStep("idle");
      // A cancel is a deliberate abort, not a failure worth an error message.
      if (!controller.signal.aborted) {
        setError("Linking failed or timed out. Request a new code and try again.");
      }
    } finally {
      setPending(null);
      abortRef.current = null;
    }
  };

  const cancel = () => abortRef.current?.abort();

  if (step === "linked" && linked === "Stremio" && session) {
    return (
      <Frame step={2}>
        <HideSeenStep token={session} />
      </Frame>
    );
  }

  if (step === "linked") {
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
            {linked} is linked.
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
                {error && (
                  <p className="mt-3 text-[14px] text-red-400" role="alert">
                    {error}
                  </p>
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
    </Frame>
  );
}
