/* eslint-disable @next/next/no-html-link-for-pages -- in-page hash links stay native anchors so the browser fires hashchange */
"use client";

import { useSyncExternalStore } from "react";
import TransitionLink from "./components/TransitionLink";
import SupporterOffer from "./components/SupporterOffer";
import Footer from "./components/Footer";
import SiteHeader from "./components/SiteHeader";
import { UnseenIntro } from "./unseen/UnseenIntro";
import { OFFERS } from "../lib/offers";
import { track } from "../lib/analytics";
import type { Site } from "../lib/sites";

type Pane = "overview" | "supporter";

const FLOW = [
  { title: "Your Letterboxd account", text: "Watchlist, diary, lists, friends" },
  { title: "Stremboxd", text: "Turns them into catalogs" },
  { title: "Stremio or Nuvio", text: "Open it like any other addon, on any device" },
];

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function paneFromHash(hash: string): Pane {
  // #free is the former "Free for good" pane, now part of Supporter: old links still land there.
  if (hash === "#supporter" || hash === "#free") return "supporter";
  return "overview";
}

/** Stremboxd's hero: the pitch, the install action and how it works. */
function StremboxdHero() {
  return (
    <div className="grid flex-1 items-center gap-10 py-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:gap-14 lg:py-8">
      <div>
        <h1 className="text-[36px] font-medium leading-[1.02] tracking-[-0.04em] sm:text-[48px] lg:text-[68px]">
          Your Letterboxd,
          <br />
          inside Stremio.
        </h1>
        <p className="mt-4 text-base leading-relaxed text-muted sm:whitespace-nowrap sm:text-[18px]">
          Watchlist, diary, friends and lists in Stremio and Nuvio.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3">
          <TransitionLink
            href="/configure"
            trackTarget="configure"
            className="btn btn-primary w-full sm:w-auto"
          >
            Install the addon
          </TransitionLink>
          <a
            href="/#supporter"
            onClick={() => track("landing_cta_clicked", { target: "pricing" })}
            className="link-quiet py-2 text-sm"
          >
            See what Supporter adds
          </a>
        </div>
      </div>

      <ol className="ml-2 border-l border-line-strong lg:ml-4">
        {FLOW.map((step) => (
          <li key={step.title} className="relative py-4 pl-8 lg:py-5 lg:pl-10">
            <span aria-hidden="true" className="absolute -left-[5px] top-[27px] h-[9px] w-[9px] rounded-full bg-foreground lg:top-[33px]" />
            <p className="text-[18px] font-medium leading-snug lg:text-[24px]">
              {step.title === "Stremboxd" ? <span translate="no">{step.title}</span> : step.title}
            </p>
            <p className="mt-0.5 text-[16px] text-dim lg:text-[18px]">{step.text}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Unseen's hero: its pitch and features, and the way into its setup (/configure on its address). */
function UnseenHero() {
  return (
    <UnseenIntro>
      <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:gap-3">
        <a href="/configure" className="btn btn-primary w-full sm:w-auto">
          Link Stremio — free
        </a>
        <a href="/#supporter" className="link-quiet py-2 text-sm">
          See what Supporter adds
        </a>
      </div>
    </UnseenIntro>
  );
}

/**
 * The landing page as a one-screen app: two panes in the same frame, each one
 * reachable by URL hash (real links, shareable, back button works). All panes
 * are in the HTML from the start; only the active one is shown. `site="unseen"`: Unseen's home,
 * with its own hero and the same Supporter offer.
 */
export default function HomeShell({ site = "stremboxd" }: { site?: Site }) {
  const pane = useSyncExternalStore(
    subscribeToHash,
    () => paneFromHash(window.location.hash),
    () => "overview" as Pane
  );

  return (
    <div className="relative flex min-h-dvh flex-col overflow-x-clip">
      <div className="beam" aria-hidden="true" />

      <SiteHeader site={site} />

      <main id="main" className="relative z-10 mx-auto flex w-full max-w-[1600px] flex-1 flex-col px-4 sm:px-6 lg:px-8">
        {/* Overview */}
        <section hidden={pane !== "overview"} className="animate-fade-in flex flex-1 flex-col">
          {site === "unseen" ? <UnseenHero /> : <StremboxdHero />}

          <ul className="mb-6 grid overflow-hidden rounded-card border border-line bg-surface/70 sm:grid-cols-3">
            <li className="border-b border-line sm:border-b-0 sm:border-r">
              <a href="/#supporter" className="grid h-full gap-1 px-4 py-4 transition-colors hover:bg-raised sm:px-5">
                {site === "unseen" ? (
                  <>
                    <span className="text-[16px] font-medium">One subscription</span>
                    <span className="text-[14px] text-dim">For Stremboxd and Unseen</span>
                  </>
                ) : (
                  <>
                    <span className="text-[16px] font-medium">What is free stays free</span>
                    <span className="text-[14px] text-dim">Free and Supporter, side by side</span>
                  </>
                )}
              </a>
            </li>
            <li className="border-b border-line sm:border-b-0 sm:border-r">
              <a href="/#supporter" className="grid h-full gap-1 px-4 py-4 transition-colors hover:bg-raised sm:px-5">
                <span className="text-[14px] text-dim">Supporter</span>
                <span className="text-[24px] font-medium tracking-[-0.03em] tabular-nums">
                  {OFFERS.supporter.price}
                  <span className="ml-1.5 text-[14px] font-normal tracking-normal text-dim">{OFFERS.supporter.period}</span>
                </span>
              </a>
            </li>
            <li>
              <a href="/#supporter" className="grid h-full gap-1 px-4 py-4 transition-colors hover:bg-raised sm:px-5">
                <span className="text-[14px] text-dim">Founder</span>
                <span className="text-[24px] font-medium tracking-[-0.03em] tabular-nums">
                  {OFFERS.founder.price}
                  <span className="ml-1.5 text-[14px] font-normal tracking-normal text-dim">{OFFERS.founder.period}</span>
                </span>
              </a>
            </li>
          </ul>
        </section>

        {/* Supporter */}
        <section hidden={pane !== "supporter"} className="animate-fade-in flex flex-1 flex-col pb-8 pt-4 lg:pb-10 lg:pt-8">
          <SupporterOffer site={site} />
        </section>
      </main>

      <Footer site={site} />
    </div>
  );
}
