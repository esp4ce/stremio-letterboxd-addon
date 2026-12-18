"use client";

import Link from "next/link";
import { Fragment, useEffect, useId, useRef, useState, type FocusEvent } from "react";
import { productLinks, type ProductId } from "../../lib/sites";

/**
 * The site's name in the header, as a small switcher between the house's two products, always in
 * the same order: the current one stands out, the other is dimmed, and the menu says in one line
 * what each does.
 * Same component on Stremboxd and Unseen, copied, not shared.
 */
export default function ProductSwitcher({ current }: { current: ProductId }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const products = productLinks(current);
  const here = products.find((product) => product.current)!;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // Tabbing past the last product closes the menu.
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!rootRef.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
  };

  return (
    <div ref={rootRef} onBlur={onBlur} className="relative order-1 sm:flex-1">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`${products.map((product) => product.name).join(" · ")}, switch product, current: ${here.name}`}
        onClick={() => setOpen((value) => !value)}
        className="group inline-flex items-center gap-1.5 rounded-control text-[16px] font-semibold tracking-tight"
      >
        {products.map((product, index) => (
          <Fragment key={product.id}>
            {index > 0 && (
              <span aria-hidden="true" className="font-normal text-dim">
                ·
              </span>
            )}
            <span
              translate="no"
              className={product.current ? "" : "font-medium text-dim transition-colors group-hover:text-muted"}
            >
              {product.name}
            </span>
          </Fragment>
        ))}
        <svg
          aria-hidden="true"
          viewBox="0 0 12 12"
          className={`ml-0.5 h-3 w-3 text-dim transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        >
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      <div
        id={menuId}
        hidden={!open}
        className="animate-fade-in absolute left-0 top-full z-30 mt-2 w-[min(18rem,calc(100vw-2rem))] rounded-card border border-line-strong bg-background p-1 shadow-2xl"
      >
        <ul aria-label="Products">
          {products.map((product) => {
            const body = (
              <>
                <span className="flex items-center justify-between gap-3">
                  <span translate="no" className={`text-[14px] font-medium ${product.current ? "text-foreground" : "text-muted"}`}>
                    {product.name}
                  </span>
                  {product.current && (
                    <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3 text-muted">
                      <path d="M2.5 6.5 5 9l4.5-6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </span>
                <span className="mt-0.5 block text-[13px] leading-snug text-dim">{product.description}</span>
              </>
            );
            const className = `block rounded-control px-3 py-2.5 transition-colors hover:bg-raised ${product.current ? "bg-raised/60" : ""}`;
            return (
              <li key={product.id}>
                {product.current ? (
                  <Link href={product.href} aria-current="true" onClick={() => setOpen(false)} className={className}>
                    {body}
                  </Link>
                ) : (
                  <a href={product.href} className={className}>
                    {body}
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
