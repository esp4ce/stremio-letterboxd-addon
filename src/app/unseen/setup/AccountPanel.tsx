"use client";

import { useState } from "react";
import LetterboxdLoginDialog from "../../components/LetterboxdLoginDialog";
import {
  accountErrorMessage,
  linkStremboxdLetterboxd,
  UNSEEN_LETTERBOXD_LOGIN_PATH,
  UnseenAccountError,
  type UnseenSession,
} from "../../../lib/unseen-session";
import { stremboxdUrl } from "../../../lib/sites";

const PROVIDER_NAMES = { letterboxd: "Letterboxd", stremio: "Stremio", nuvio: "Nuvio" } as const;

/** The account's Letterboxd username, or null when Letterboxd is not linked. */
export function letterboxdOf(session: UnseenSession): { username: string | null } | null {
  const identity = session.identities.find((i) => i.provider === "letterboxd");
  return identity ? { username: identity.provider === "letterboxd" ? identity.username ?? null : null } : null;
}

/**
 * Letterboxd for the member on Unseen: without a session, a sign-in; with one, a link. The account
 * signed in on Stremboxd in this browser is offered first, without a password. A link may merge
 * two accounts: `onSession` gets the session afterwards, whichever account it is on.
 */
export function LetterboxdSignIn({
  stremboxdUsername,
  linking,
  onSession,
  notify,
}: {
  /** The Letterboxd account signed in on Stremboxd in this browser, if any. */
  stremboxdUsername: string | null;
  /** True when a member is signed in to Unseen: the Letterboxd account is linked to theirs. */
  linking: boolean;
  onSession: (session: UnseenSession) => void;
  notify: (message: string, tone: "error" | "success") => void;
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
    </div>
  );
}

/**
 * Who is signed in to Unseen: the Linked Identities, sign out, and the Letterboxd block. Without
 * Letterboxd, its features say they need a link (the full account screens come with #32).
 */
export function AccountPanel({
  session,
  stremboxdUsername,
  onSession,
  onSignOut,
  notify,
}: {
  session: UnseenSession;
  stremboxdUsername: string | null;
  onSession: (session: UnseenSession) => void;
  onSignOut: () => void;
  notify: (message: string, tone: "error" | "success") => void;
}) {
  const letterboxd = letterboxdOf(session);
  const others = session.identities.filter((i) => i.provider !== "letterboxd");

  return (
    <section className="mx-auto mt-6 w-full max-w-[720px] rounded-card border border-line p-4 sm:p-5" aria-labelledby="unseen-account-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="unseen-account-title" className="text-[18px] font-medium text-foreground">
          Your account
        </h2>
        <div className="flex items-center gap-4">
          {/* The Stremboxd Account page lives on Stremboxd's address. */}
          <a href={stremboxdUrl("/account")} className="link-quiet py-1 text-sm">
            Manage account
          </a>
          <button type="button" onClick={onSignOut} className="link-quiet py-1 text-sm">
            Sign out
          </button>
        </div>
      </div>
      <ul className="mt-3 space-y-2 text-[14px]">
        {others.map((identity) => (
          <li key={identity.provider} className="flex items-center justify-between gap-3">
            <span className="text-foreground">{PROVIDER_NAMES[identity.provider]}</span>
            <span className="text-dim">linked</span>
          </li>
        ))}
        <li className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-foreground">
            Letterboxd
            {letterboxd?.username && <span className="text-dim"> · @{letterboxd.username}</span>}
          </span>
          {letterboxd ? (
            <span className="text-dim">linked</span>
          ) : (
            <span className="text-dim">not linked</span>
          )}
        </li>
      </ul>
      {!letterboxd && (
        <div className="mt-4 border-t border-line pt-4">
          <p className="text-[14px] text-muted">
            Letterboxd ratings on every catalog, and your Letterboxd films counted as seen, need your Letterboxd account.
          </p>
          <div className="mt-3">
            <LetterboxdSignIn stremboxdUsername={stremboxdUsername} linking onSession={onSession} notify={notify} />
          </div>
        </div>
      )}
      {session.supporter && <p className="mt-3 text-[12px] text-dim">Supporter: every catalog of every addon.</p>}
    </section>
  );
}
