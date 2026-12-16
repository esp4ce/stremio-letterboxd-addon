"use client";

import { useEffect, useRef, useState } from "react";
import SiteHeader from "../../components/SiteHeader";
import Footer from "../../components/Footer";
import { StremioLinkCodePanel } from "../../components/StremioLinkCodePanel";
import { requestStremioLinkCode, waitForStremioLink, type UnseenLinkCode } from "../../../lib/unseen-link";

type Step = "idle" | "linking" | "linked";

/**
 * Unseen setup, step 1: link Stremio. Linking creates the member's Stremboxd
 * Account (or signs them back in to it). The session token stays in this page's
 * memory, like a Letterboxd sign-in without "remember me".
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
      if (controller.signal.aborted) {
        setStep("idle");
        return;
      }
      setError("Linking failed or timed out. Request a new code and try again.");
      setStep("idle");
    } finally {
      setCode(null);
      abortRef.current = null;
    }
  };

  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />

      <main id="main" className="mx-auto w-full max-w-[640px] flex-1 px-4 py-10 sm:px-6">
        <p className="text-[14px] text-dim">Step 1 of 4</p>
        <h1 className="mt-1 text-[28px] font-medium text-foreground">Link Stremio</h1>
        <p className="mt-2 text-[16px] text-muted">
          Unseen reads which titles you have watched in Stremio, and lists your addons in their real order.
        </p>

        <div className="mt-6 space-y-3">
          {step === "linked" ? (
            <div className="rounded-control bg-raised px-4 py-3.5" role="status">
              <p className="text-[16px] font-medium text-foreground">Stremio linked</p>
              <p className="mt-0.5 text-[14px] text-dim">Your Stremboxd account is ready.</p>
            </div>
          ) : step === "linking" && code ? (
            <StremioLinkCodePanel code={code} onCancel={() => abortRef.current?.abort()} />
          ) : (
            <button
              type="button"
              onClick={linkStremio}
              disabled={step === "linking"}
              className="btn btn-primary"
            >
              {step === "linking" ? "Linking…" : "Link Stremio — free"}
            </button>
          )}

          <p className="text-[14px] text-dim">
            What we store: your Stremio account id, and your Stremio key encrypted and held only by the Unseen
            service. Never your password or email.
          </p>

          {error && (
            <p className="text-[14px] text-red-400" role="alert">
              {error}
            </p>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
}
