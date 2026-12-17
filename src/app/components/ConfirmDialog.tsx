"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * A choice the member confirms before it is carried out, as a dialog over the page. With
 * `typeToConfirm`, the confirm button waits until they typed that word (an irreversible choice).
 * Closing does nothing; while `busy`, it cannot be closed.
 */
export default function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  busyLabel,
  busy = false,
  typeToConfirm,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  busyLabel: string;
  busy?: boolean;
  typeToConfirm?: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [typed, setTyped] = useState("");
  const titleId = useId();
  const inputId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      titleRef.current?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const confirmed = !typeToConfirm || typed.trim().toLowerCase() === typeToConfirm.toLowerCase();

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      onClose={() => {
        setTyped("");
        onClose();
      }}
      onClick={(e) => {
        // A click on the backdrop lands on the <dialog> itself.
        if (e.target === e.currentTarget && !busy) dialogRef.current?.close();
      }}
      className="m-auto max-h-dvh w-full max-w-[560px] overflow-y-auto overscroll-contain bg-transparent px-4 py-6 text-foreground backdrop:bg-background/90 backdrop:backdrop-blur-sm sm:px-6"
    >
      <div className="surface animate-fade-in p-5 sm:p-7">
        {/* Initial focus on the title: no keyboard popping up on mobile. */}
        <h2 id={titleId} ref={titleRef} tabIndex={-1} className="text-[22px] font-medium leading-tight tracking-[-0.02em] sm:text-[26px]">
          {title}
        </h2>
        <div className="mt-4 space-y-3 text-[14px] leading-relaxed text-muted">{children}</div>
        <form
          className="mt-6 grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (confirmed && !busy) onConfirm();
          }}
        >
          {typeToConfirm && (
            <div className="grid gap-2">
              <label htmlFor={inputId} className="text-[14px] text-muted">
                Type <span className="font-mono text-foreground">{typeToConfirm}</span> to confirm
              </label>
              <input
                id={inputId}
                type="text"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                disabled={busy}
                className="field-input"
              />
            </div>
          )}
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => dialogRef.current?.close()} disabled={busy} className="btn btn-ghost w-full sm:w-auto">
              Cancel
            </button>
            <button type="submit" disabled={!confirmed || busy} className="btn btn-primary w-full sm:w-auto">
              {busy ? busyLabel : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
