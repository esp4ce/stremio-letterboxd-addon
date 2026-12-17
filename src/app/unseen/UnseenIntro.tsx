import type { ReactNode } from "react";

/** What Unseen adds on top of Stremboxd (PRD esp4ce/unseen-core#1: Hide, Arrange, Badges & ratings). */
const FEATURES = [
  { title: "Hide what you have seen", text: "In every catalog of every addon" },
  { title: "Letterboxd ratings on every catalog", text: "The average rating on each poster, whatever the addon" },
  { title: "Arrange your home", text: "Order, rename and hide rows, free for everyone" },
] as const;

/**
 * Unseen's pitch, shared by its home (/) and the first step of its setup (/configure): the
 * headline on the left, `children` (the page's actions) under it, the features on the right.
 */
export function UnseenIntro({ children }: { children: ReactNode }) {
  return (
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

        <div className="mt-7">{children}</div>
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
  );
}
