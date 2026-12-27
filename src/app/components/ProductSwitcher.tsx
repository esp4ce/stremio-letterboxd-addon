"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FocusEvent } from "react";
import ProductMark from "./ProductMark";
import { SWITCHER_SUPPORTER, productLinks, type ProductId } from "../../lib/sites";

/**
 * The header's app switcher: a grid button opening the house's three products, always in the same
 * order, each with its mark and one line on what it does. The current one says so, the others
 * lead to their own sites. The panel ends on the Supporter plan the three share.
 * Same component on Stremboxd, Unseen and Traktboxd, copied, not shared.
 */
export default function ProductSwitcher({ current }: { current: ProductId }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const products = productLinks(current);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    // The home's panes follow the hash: moving to another pane closes the panel.
    window.addEventListener("hashchange", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("hashchange", close);
    };
  }, [open]);

  // Tabbing past the last link closes the panel.
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!rootRef.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
  };

  const close = () => setOpen(false);
  const rowClass = "flex min-h-16 items-center gap-3.5 rounded-control px-3 py-2.5 transition-colors hover:bg-raised";

  return (
    <div ref={rootRef} onBlur={onBlur} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-label="Switch app"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className={`flex h-11 w-11 items-center justify-center rounded-control border transition-colors hover:border-line-strong hover:bg-raised sm:h-10 sm:w-10 ${
          open ? "border-line-strong bg-raised" : "border-line"
        }`}
      >
        <svg aria-hidden="true" viewBox="0 0 18 18" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="2" y="2" width="5.5" height="5.5" rx="1.5" />
          <rect x="10.5" y="2" width="5.5" height="5.5" rx="1.5" />
          <rect x="2" y="10.5" width="5.5" height="5.5" rx="1.5" />
          <rect x="10.5" y="10.5" width="5.5" height="5.5" rx="1.5" />
        </svg>
      </button>

      <div
        id={panelId}
        hidden={!open}
        className="animate-fade-in absolute left-0 top-full z-50 mt-2 w-[min(22.5rem,calc(100vw-2rem))] rounded-card border border-line-strong bg-surface p-1.5 shadow-2xl"
      >
        <p className="px-3 pb-2 pt-2.5 font-mono text-[12px] text-dim">Stremboxd apps</p>
        <ul aria-label="Apps">
          {products.map((product) => {
            const body = (
              <>
                <ProductMark product={product.id} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span translate="no" className="text-[15px] font-medium text-foreground">
                    {product.name}
                  </span>
                  <span className="text-[13px] leading-snug text-muted">{product.description}</span>
                </span>
                {product.current ? (
                  <span className="shrink-0 rounded-full border border-line-strong px-2 py-0.5 font-mono text-[11px] text-foreground">Here</span>
                ) : (
                  <svg aria-hidden="true" viewBox="0 0 16 16" className="h-4 w-4 shrink-0 text-muted" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 11 11 5M6 5h5v5" />
                  </svg>
                )}
              </>
            );
            return (
              <li key={product.id}>
                {product.current ? (
                  <Link href={product.href} aria-current="true" onClick={close} className={`${rowClass} bg-raised`}>
                    {body}
                  </Link>
                ) : (
                  <a href={product.href} onClick={close} className={rowClass}>
                    {body}
                  </a>
                )}
              </li>
            );
          })}
        </ul>
        <div className="mx-1.5 mb-0.5 mt-1.5 flex items-center justify-between gap-3 border-t border-line px-1.5 pt-1.5">
          <span className="text-[13px] text-muted">{SWITCHER_SUPPORTER.text}</span>
          {/* A native anchor: the home's panes follow the hash, which only a real hashchange updates. */}
          <a
            href={SWITCHER_SUPPORTER.href}
            onClick={close}
            className="py-2.5 text-[13px] text-foreground underline underline-offset-[3px] transition-colors hover:text-muted"
          >
            {SWITCHER_SUPPORTER.label}
          </a>
        </div>
      </div>
    </div>
  );
}
