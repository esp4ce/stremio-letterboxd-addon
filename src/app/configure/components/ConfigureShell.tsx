"use client";

import type { ReactNode } from "react";
import SiteHeader from "../../components/SiteHeader";
import Footer from "../../components/Footer";
import { ConfigureSteps } from "./ConfigureSteps";
import type { Site } from "../../../lib/sites";

/**
 * The frame of a configuration once signed in, shared by Stremboxd's /configure and Unseen's: the
 * site header, the step progress, then one card with the sections as tabs on the left (a row on a
 * phone), the open section in the middle, and the side panel on the right (its action stuck to the
 * bottom of a phone's screen). Each page keeps its own sections, content and panel.
 */
export function ConfigureShell<Id extends string>({
  site,
  header,
  steps,
  sections,
  current,
  onSection,
  children,
  aside,
}: {
  site?: Site;
  /** Page-specific controls on the right of the header (who is signed in). */
  header?: ReactNode;
  /** The step labels of the progress bar; Stremboxd's by default. */
  steps?: readonly string[];
  sections: ReadonlyArray<{ id: Id; label: string }>;
  current: Id;
  onSection: (id: Id) => void;
  children: ReactNode;
  aside: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground lg:h-dvh">
      <SiteHeader site={site}>{header}</SiteHeader>

      <ConfigureSteps current={2} steps={steps} />

      <main id="main" className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col px-4 pb-4 sm:px-6 lg:px-8 lg:min-h-0">
        <div className="animate-fade-in grid flex-1 grid-cols-[minmax(0,1fr)] overflow-hidden rounded-card border border-line lg:min-h-0 lg:grid-cols-[220px_minmax(0,1fr)_320px]">
          <nav
            aria-label="Configuration sections"
            className="flex gap-1 overflow-x-auto border-b border-line p-2 lg:flex-col lg:overflow-visible lg:border-b-0 lg:border-r lg:p-3"
          >
            {sections.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onSection(s.id)}
                aria-current={current === s.id ? "true" : undefined}
                className={`shrink-0 rounded-control px-4 py-3 text-left text-[16px] transition-colors ${
                  current === s.id ? "bg-raised text-foreground" : "text-muted hover:text-foreground"
                }`}
              >
                {s.label}
              </button>
            ))}
          </nav>

          <div className="panel-scroll min-w-0 p-4 sm:p-6 lg:overflow-y-auto">{children}</div>

          <aside className="sticky bottom-0 flex min-h-0 flex-col gap-4 border-t border-line bg-background p-4 lg:static lg:border-l lg:border-t-0 lg:bg-transparent lg:p-5">
            {aside}
          </aside>
        </div>
      </main>

      <Footer site={site} />
    </div>
  );
}

/**
 * The top of the side panel, shown from a laptop's width up: a title, a few figures, then a
 * numbered list (the catalogs or addons, in their order). `children` comes after the list.
 */
export function ConfigureSummary({
  title,
  rows,
  listTitle,
  list,
}: {
  title: string;
  /** `numeric` lines its figures up (tabular numbers). */
  rows: ReadonlyArray<{ label: string; value: ReactNode; numeric?: boolean }>;
  listTitle: string;
  list: ReadonlyArray<{ key: string; name: string }>;
}) {
  return (
    <div className="hidden min-h-0 flex-1 flex-col lg:flex">
      <p className="font-mono text-xs text-dim">{title}</p>
      <dl className="mt-3 divide-y divide-line border-y border-line text-[14px]">
        {rows.map((row) => (
          <div key={row.label} className="flex justify-between py-2.5">
            <dt className="text-muted">{row.label}</dt>
            <dd className={row.numeric ? "tabular-nums" : undefined}>{row.value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-5 font-mono text-xs text-dim">{listTitle}</p>
      <ol className="panel-scroll mt-2 min-h-0 flex-1 overflow-y-auto text-[14px]">
        {list.map((item, index) => (
          <li key={item.key} className="flex gap-3 border-b border-line py-2 text-muted">
            <span className="w-5 shrink-0 text-right font-mono text-[12px] tabular-nums text-dim">{index + 1}</span>
            <span className="min-w-0 truncate">{item.name}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
