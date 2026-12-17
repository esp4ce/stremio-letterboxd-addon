"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore, type ReactNode } from "react";
import TransitionLink from "./TransitionLink";
import ThemeToggle from "./ThemeToggle";
import { stremboxdUrl, unseenPublicPath } from "../../lib/sites";

type NavId = "overview" | "supporter" | "faq";

type Site = "stremboxd" | "unseen";

const NAV: { id: NavId; label: string; href: string; short?: string }[] = [
  { id: "overview", label: "Overview", href: "/" },
  { id: "supporter", label: "Supporter", href: "/#supporter" },
  { id: "faq", label: "FAQ", href: "/faq" },
];

/** Unseen's address has its own pages (/, /configure); the offer and the FAQ are still Stremboxd's. */
const UNSEEN_NAV: typeof NAV = [
  { id: "overview", label: "Overview", href: "/" },
  { id: "supporter", label: "Supporter", href: stremboxdUrl("/#supporter") },
  { id: "faq", label: "FAQ", href: stremboxdUrl("/faq") },
];

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/**
 * One top bar for every public page: wordmark, the places a visitor can
 * go, and the install action. `children` adds page-specific controls on the
 * right (for example the way back inside the configuration). `site="unseen"`
 * on Unseen's pages, which are served from Unseen's own address.
 */
export default function SiteHeader({ children, site = "stremboxd" }: { children?: ReactNode; site?: Site }) {
  const unseen = site === "unseen";
  // Unseen's pages render as /unseen/... on the server and show their short path in the browser:
  // both read the same, so the first render matches.
  const rawPathname = usePathname();
  const pathname = unseen ? (unseenPublicPath(rawPathname) ?? rawPathname) : rawPathname;
  const hash = useSyncExternalStore(
    subscribeToHash,
    () => window.location.hash,
    () => ""
  );

  const active: NavId | null =
    pathname === "/"
      ? hash === "#supporter" || hash === "#free"
        ? "supporter"
        : "overview"
      : pathname.startsWith("/faq")
        ? "faq"
        : null;

  // Inside a setup flow (the addon's or Unseen's), the install call to action would pull the member out of it.
  const inSetupFlow = pathname.startsWith("/configure") || pathname.startsWith("/unseen/setup");
  const nav = unseen ? UNSEEN_NAV : NAV;

  return (
    <header className="relative z-10 mx-auto w-full max-w-[1600px] px-4 pb-4 pt-3.5 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <Link
          href="/"
          translate="no"
          className="order-1 rounded-control text-[16px] font-semibold tracking-tight sm:flex-1"
        >
          {unseen ? "Unseen" : "Stremboxd"}
        </Link>

        <nav aria-label="Main" className="order-3 w-full sm:order-2 sm:w-auto">
          <ul className="flex gap-0.5 rounded-card border border-line p-1">
            {nav.map((item) => (
              <li key={item.id} className="flex-1 sm:flex-none">
                {item.id === "faq" && !unseen ? (
                  <TransitionLink
                    href={item.href}
                    trackTarget="faq"
                    ariaCurrent={active === item.id ? "page" : undefined}
                    className={`block rounded-control px-2.5 py-2 text-center text-[14px] transition-colors sm:px-3 sm:py-1.5 sm:text-[14px] ${
                      active === item.id ? "bg-raised text-foreground" : "text-muted hover:text-foreground"
                    }`}
                  >
                    {item.label}
                  </TransitionLink>
                ) : (
                  <a
                    href={item.href}
                    aria-current={active === item.id ? "page" : undefined}
                    className={`block whitespace-nowrap rounded-control px-2.5 py-2 text-center text-[14px] transition-colors sm:px-3 sm:py-1.5 sm:text-[14px] ${
                      active === item.id ? "bg-raised text-foreground" : "text-muted hover:text-foreground"
                    }`}
                  >
                    {item.short ? (
                      <>
                        <span className="min-[400px]:hidden">{item.short}</span>
                        <span className="hidden min-[400px]:inline">{item.label}</span>
                      </>
                    ) : (
                      item.label
                    )}
                  </a>
                )}
              </li>
            ))}
          </ul>
        </nav>

        <div className="order-2 ml-auto flex items-center gap-3 sm:order-3 sm:ml-0 sm:flex-1 sm:justify-end sm:gap-4">
          {children}
          <ThemeToggle />
          {!inSetupFlow && unseen && (
            <a href="/configure" className="btn btn-primary btn-sm">
              <span className="sm:hidden">Set up</span>
              <span className="hidden sm:inline">Set up Unseen</span>
            </a>
          )}
          {!inSetupFlow && !unseen && (
            <TransitionLink
              href="/configure"
              trackTarget="configure"
              className="btn btn-primary btn-sm"
            >
              <span className="sm:hidden">Install</span>
              <span className="hidden sm:inline">Install the addon</span>
            </TransitionLink>
          )}
        </div>
      </div>
    </header>
  );
}
