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
import type { LinkPlatform } from "../../components/usePlatformLink";

const PROVIDER_NAMES = { letterboxd: "Letterboxd", stremio: "Stremio", nuvio: "Nuvio" } as const;

/**
 * Where Letterboxd is not linked yet: the way to Stremboxd, the addon that brings a Letterboxd
 * account to Stremio and Nuvio.
 */
export function StremboxdPitch() {
  return (
    <span className="block">
      <a href={stremboxdUrl("/")} className="link-quiet">
        <span translate="no">Stremboxd</span>
      </a>
      : your Letterboxd in Stremio and Nuvio.
    </span>
  );
}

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

const ROW = "flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-control bg-raised px-4 py-3.5";

/**
 * The Accounts tab of Unseen's /configure: who is signed in, as rows in the look of Stremboxd's
 * Accounts tab. Stremio and Nuvio linked or a way to link them (`onLink`, its code shown by the
 * page), Letterboxd linked or a way to link it, supporter access, and the way to the Stremboxd
 * Account page (unlinking, subscription, deletion) and to sign out.
 */
export function AccountPanel({
  session,
  stremboxdUsername,
  linking,
  onLink,
  onSession,
  onSignOut,
  notify,
}: {
  session: UnseenSession;
  stremboxdUsername: string | null;
  /** The platform being linked now, if any. */
  linking: LinkPlatform | null;
  onLink: (platform: LinkPlatform) => void;
  onSession: (session: UnseenSession) => void;
  onSignOut: () => void;
  notify: (message: string, tone: "error" | "success") => void;
}) {
  const letterboxd = letterboxdOf(session);
  const linked = (provider: "stremio" | "nuvio") => session.identities.some((i) => i.provider === provider);
  const platforms: Array<{ provider: "stremio" | "nuvio"; platform: LinkPlatform }> = [
    { provider: "stremio", platform: "Stremio" },
    { provider: "nuvio", platform: "Nuvio" },
  ];

  return (
    <section aria-labelledby="unseen-account-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="unseen-account-title" className="text-[18px] font-medium text-foreground">
          Your account
        </h3>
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
      <p className="mt-1 text-[14px] text-dim">One account for Stremboxd and Unseen. Unlink a platform or manage your subscription from your account.</p>

      <ul className="mt-4 space-y-2">
        {platforms.map(({ provider, platform }) => (
          <li key={provider} className={ROW}>
            <div className="min-w-0">
              <p className="text-[16px] font-medium text-foreground">{PROVIDER_NAMES[provider]}</p>
              <p className="mt-0.5 text-[14px] text-dim">{linked(provider) ? "Linked" : "Not linked"}</p>
            </div>
            {!linked(provider) && (
              <button type="button" onClick={() => onLink(platform)} disabled={linking !== null} className="btn btn-ghost btn-sm shrink-0">
                {linking === platform ? "Linking…" : "Link"}
              </button>
            )}
          </li>
        ))}
        <li className={ROW}>
          <div className="min-w-0">
            <p className="text-[16px] font-medium text-foreground">Letterboxd</p>
            <p className="mt-0.5 text-[14px] text-dim">
              {letterboxd ? (letterboxd.username ? `Linked · @${letterboxd.username}` : "Linked") : "Needed to count your Letterboxd films as seen."}
              {!letterboxd && <StremboxdPitch />}
            </p>
          </div>
          {!letterboxd && <LetterboxdSignIn stremboxdUsername={stremboxdUsername} linking onSession={onSession} notify={notify} />}
        </li>
        <li className={ROW}>
          <div className="min-w-0">
            <p className="text-[16px] font-medium text-foreground">{session.supporter ? "Supporter" : "Free"}</p>
            <p className="mt-0.5 text-[14px] text-dim">
              {session.supporter ? "Every catalog of every addon." : "Every Stremboxd catalog, plus 3 catalogs of your other addons."}
            </p>
          </div>
          {!session.supporter && (
            // eslint-disable-next-line @next/next/no-html-link-for-pages -- Unseen's pages are served under another app path: full page loads, as everywhere on Unseen's address
            <a href="/#supporter" className="btn btn-ghost btn-sm shrink-0">
              See what Supporter adds
            </a>
          )}
        </li>
      </ul>
    </section>
  );
}
