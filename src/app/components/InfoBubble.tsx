"use client";

import type { ReactNode } from "react";

/**
 * A label with an optional small "i" button. The button hands the fine print to
 * `onOpen` (shown as a toast), so nothing opens inline and the layout never shifts.
 */
export default function InfoBubble({
  info,
  onOpen,
  children,
}: {
  info?: string;
  onOpen: (info: string) => void;
  children: ReactNode;
}) {
  if (!info) return <>{children}</>;

  return (
    <div className="flex min-w-0 items-center gap-1">
      {children}
      <button
        type="button"
        onClick={() => onOpen(info)}
        aria-label="More information"
        className="-my-1 flex h-8 w-8 flex-shrink-0 cursor-help items-center justify-center rounded-full text-dim transition-colors hover:text-foreground"
      >
        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" strokeWidth={1.75} />
          <path d="M12 16v-4.5M12 8h.01" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  );
}
