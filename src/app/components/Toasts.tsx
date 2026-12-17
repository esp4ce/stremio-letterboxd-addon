"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";

/** Stremboxd's toasts, as /configure shows them: errors, heads-ups (upsell, fine print) and successes. */
export interface ToastItem {
  id: number;
  message: ReactNode;
  tone: "error" | "upsell" | "success";
}

/** The toasts on a page: `show` adds one for `durationMs`, `dismiss` takes one away, `clear` all of them. */
export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const idRef = useRef(0);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  const show = useCallback(
    (message: ReactNode, tone: ToastItem["tone"], durationMs: number) => {
      const id = ++idRef.current;
      setToasts((prev) => [...prev, { id, message, tone }]);
      setTimeout(() => dismiss(id), durationMs);
    },
    [dismiss],
  );

  const clear = useCallback(() => setToasts([]), []);

  return { toasts, show, dismiss, clear };
}

/** The stack of toasts, top right (top, full width, on a phone). */
export function ToastStack({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: number) => void }) {
  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed inset-x-4 top-4 z-[90] flex flex-col gap-2.5 sm:left-auto sm:right-6 sm:top-6 sm:w-[360px]">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto animate-fade-in relative overflow-hidden rounded-card border border-line-strong bg-background px-4 py-3.5 shadow-2xl"
        >
          <span
            className={`absolute inset-y-0 left-0 w-0.5 ${
              toast.tone === "upsell"
                ? "bg-amber-500/80"
                : toast.tone === "success"
                  ? "bg-emerald-500/80"
                  : "bg-red-500/80"
            }`}
          />
          <div className="min-w-0 flex-1 pl-2 pr-8">
            <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-dim">
              {toast.tone === "upsell" ? "Heads up" : toast.tone === "success" ? "Success" : "Error"}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-foreground">{toast.message}</p>
          </div>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            className="absolute right-2.5 top-2.5 text-dim transition-colors hover:text-foreground"
            aria-label="Dismiss error notification"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      ))}
    </div>
  );
}
