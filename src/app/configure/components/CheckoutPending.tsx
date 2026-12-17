"use client";

/**
 * Where a checkout's return stands while supporter access is confirmed, as /configure shows it on
 * both sites: still confirming, paid but slow to show (Founder), or a tab that lost its session.
 * `onContinue` leaves this screen (to the settings, or to sign in again).
 */
export function CheckoutPending({
  state,
  thanks,
  onContinue,
}: {
  state: "confirming" | "slow" | "needs-login";
  /** The thank-you line, naming what the member supports. */
  thanks: string;
  onContinue: () => void;
}) {
  return (
    <div className="text-center" role="status">
      {state === "slow" ? (
        <>
          <h1 className="text-[28px] font-medium tracking-[-0.03em]">Payment received.</h1>
          <p className="mt-3 text-[16px] leading-relaxed text-muted">{thanks}</p>
          <p className="mt-2 text-sm leading-relaxed text-dim">
            Founder access can take a minute to show up. Nothing else to do: reload this page in a little while.
          </p>
          <button type="button" onClick={onContinue} className="btn btn-ghost mt-6 w-full">
            Continue for now
          </button>
        </>
      ) : state === "needs-login" ? (
        <>
          <h1 className="text-[28px] font-medium tracking-[-0.03em]">Payment received.</h1>
          <p className="mt-3 text-[16px] leading-relaxed text-muted">{thanks}</p>
          <p className="mt-2 text-sm leading-relaxed text-dim">
            This tab lost your session during checkout. Log back in to activate your supporter session.
          </p>
          <button type="button" onClick={onContinue} className="btn btn-primary mt-6 w-full">
            Log in
          </button>
        </>
      ) : (
        <>
          <h1 className="text-[28px] font-medium tracking-[-0.03em]">Confirming your payment…</h1>
          <p className="mt-3 text-sm leading-relaxed text-dim">This can take a minute. If nothing happens, reload this page.</p>
        </>
      )}
    </div>
  );
}
