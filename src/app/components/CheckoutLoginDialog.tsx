"use client";

import LetterboxdLoginDialog from "./LetterboxdLoginDialog";
import { track } from "../../lib/analytics";
import { setInMemorySessionToken } from "../../lib/session-token";
import type { CheckoutOffer } from "../../lib/billing";

/**
 * Letterboxd sign-in shown over the offer when a checkout click comes back 401.
 * The session stays in memory (as on /configure for a non-supporter), so the
 * checkout opens right after, in the same tab, without leaving the page.
 */
export default function CheckoutLoginDialog({
  offer,
  onClose,
  onLoggedIn,
}: {
  /** The offer being bought; null keeps the dialog closed. */
  offer: CheckoutOffer | null;
  onClose: () => void;
  onLoggedIn: (entitled: boolean) => void;
}) {
  return (
    <LetterboxdLoginDialog
      open={offer !== null}
      onClose={onClose}
      extraBody={{ rememberMe: false }}
      onSignedIn={(answer, method) => {
        setInMemorySessionToken(typeof answer.userToken === "string" ? answer.userToken : null);
        const entitled = answer.entitled === true;
        track("login_succeeded", { method, entitled, remember_me: false });
        onLoggedIn(entitled);
      }}
    />
  );
}
