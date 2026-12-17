"use client";

import { useState } from "react";
import LetterboxdLoginDialog from "./LetterboxdLoginDialog";
import {
  accountErrorMessage,
  linkStremboxdLetterboxd,
  UNSEEN_LETTERBOXD_LOGIN_PATH,
  UnseenAccountError,
  type UnseenSession,
} from "../../lib/unseen-session";

/**
 * Letterboxd for the Stremboxd Account (the Accounts tab): without a session, a sign-in; with one, a link.
 * The account signed in on Stremboxd in this browser is offered first, without a password. A link
 * may merge two accounts: `onSession` gets the session afterwards, whichever account it is on.
 * With `buttonClassName`, a single button sized like the other rows' (the Accounts tab).
 */
export function LetterboxdSignIn({
  stremboxdUsername,
  linking,
  onSession,
  notify,
  buttonClassName,
}: {
  /** The Letterboxd account signed in on Stremboxd in this browser, if any. */
  stremboxdUsername: string | null;
  /** True when a member is signed in: the Letterboxd account is linked to theirs. */
  linking: boolean;
  onSession: (session: UnseenSession) => void;
  notify: (message: string, tone: "error" | "success") => void;
  /** One button with this class: "Link @username" for the account on Stremboxd, otherwise "Link". */
  buttonClassName?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);

  const fromStremboxd = async () => {
    setBusy(true);
    try {
      onSession(await linkStremboxdLetterboxd());
      notify(linking ? "Letterboxd is linked." : "You're signed in.", "success");
    } catch (error) {
      const code = error instanceof UnseenAccountError ? error.code : null;
      notify(accountErrorMessage(code) ?? "Letterboxd couldn't be linked. Try again in a moment.", "error");
    } finally {
      setBusy(false);
    }
  };

  const dialog = (
    <LetterboxdLoginDialog
      open={dialogOpen}
      onClose={() => setDialogOpen(false)}
      path={UNSEEN_LETTERBOXD_LOGIN_PATH}
      submitLabel={linking ? "Link Letterboxd" : "Sign in"}
      failureMessage={accountErrorMessage}
      onSignedIn={(answer) => {
        setDialogOpen(false);
        onSession(answer as unknown as UnseenSession);
        notify(linking ? "Letterboxd is linked." : "You're signed in.", "success");
      }}
    />
  );

  if (buttonClassName) {
    return (
      <>
        <button
          type="button"
          onClick={() => (stremboxdUsername ? void fromStremboxd() : setDialogOpen(true))}
          disabled={busy}
          className={buttonClassName}
        >
          {busy ? "Linking…" : stremboxdUsername ? `Link @${stremboxdUsername}` : "Link"}
        </button>
        {dialog}
      </>
    );
  }

  return (
    <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:flex-wrap sm:items-center">
      {stremboxdUsername && (
        <button type="button" onClick={() => void fromStremboxd()} disabled={busy} className="btn btn-primary w-full sm:w-auto">
          {busy
            ? "Linking…"
            : linking
              ? `Link @${stremboxdUsername}, signed in on Stremboxd`
              : `Continue as @${stremboxdUsername}, signed in on Stremboxd`}
        </button>
      )}
      <button
        type="button"
        onClick={() => setDialogOpen(true)}
        disabled={busy}
        className={stremboxdUsername ? "link-quiet py-2 text-sm" : "btn btn-primary w-full sm:w-auto"}
      >
        {stremboxdUsername ? "Use another Letterboxd account" : linking ? "Link Letterboxd" : "Sign in with Letterboxd"}
      </button>
      {dialog}
    </div>
  );
}
