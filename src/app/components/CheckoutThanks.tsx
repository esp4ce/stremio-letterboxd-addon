"use client";

import { useState } from "react";

/**
 * What the success toast says right after a confirmed checkout: the thank-you, and the one thing worth
 * doing next. Only inline content: a toast renders its message inside a paragraph.
 */
export function CheckoutThanks({
  founder,
  autoLogOn,
  onEnableAutoLog,
}: {
  founder: boolean;
  /** Auto-log to Diary is already on: nothing to offer. */
  autoLogOn: boolean;
  /** Turns Auto-log to Diary on; resolves to whether it worked. Nothing is enabled without this click. */
  onEnableAutoLog: () => Promise<boolean>;
}) {
  const [state, setState] = useState<"idle" | "saving" | "done" | "error">("idle");

  const enable = async () => {
    setState("saving");
    setState((await onEnableAutoLog()) ? "done" : "error");
  };

  return (
    <>
      <span className="block font-medium">{founder ? "You\u2019re a Founder." : "You\u2019re a Supporter."}</span>
      <span className="block text-muted">Thank you. Your support pays the hosting.</span>

      {state === "done" ? (
        <span className="mt-3 block text-muted" role="status">
          Auto-log to Diary is on.
        </span>
      ) : (
        !autoLogOn && (
          <>
            <button type="button" onClick={enable} disabled={state === "saving"} className="btn btn-primary mt-3 w-full">
              {state === "saving" ? "Turning on…" : "Turn on Auto-log to Diary"}
            </button>
            <span className="mt-2 block text-[14px] text-dim">
              {state === "error"
                ? "Couldn\u2019t turn it on right now. Try again, or later from your settings."
                : "Films you finish in Stremio land in your diary, dated."}
            </span>
          </>
        )
      )}

      {founder && (
        <span className="mt-3 block text-[14px] text-dim">
          If you also have a subscription, it keeps renewing until you cancel it from the portal.
        </span>
      )}
    </>
  );
}
