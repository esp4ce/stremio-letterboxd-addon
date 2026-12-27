"use client";

import { useState } from "react";
import ConfirmDialog from "./ConfirmDialog";
import { LetterboxdSignIn } from "./LetterboxdSignIn";
import { UnlinkEffects } from "./UnlinkEffects";
import { TRAKTBOXD_MEMBER_URL } from "../../lib/sites";
import { accountChangeMessage, deleteAccount, PORTAL_URL, traktOnAccount, unlinkIdentity } from "../../lib/stremboxd-account";
import { UnseenAccountError, type UnseenIdentity, type UnseenSession } from "../../lib/unseen-session";
import type { LinkPlatform } from "./usePlatformLink";

/*
 * The Accounts tab of the settings, the same on Stremboxd and on Unseen: this file is copied
 * as it is between the two sites (stremio-letterboxd-addons and unseen-core/web), like
 * SupporterOffer, and UnlinkEffects goes with it. Change both.
 */

type Provider = UnseenIdentity["provider"];

const PROVIDERS: ReadonlyArray<{ provider: Provider; name: string; platform?: LinkPlatform }> = [
  { provider: "stremio", name: "Stremio", platform: "Stremio" },
  { provider: "nuvio", name: "Nuvio", platform: "Nuvio" },
  { provider: "letterboxd", name: "Letterboxd" },
];

const ROW = "flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-control bg-raised px-4 py-3.5";
/** The panel's buttons: filled, without an outline, a step lighter than the row they sit on. */
const BUTTON = "btn btn-sm shrink-0 bg-line text-foreground hover:bg-line-strong";

/** The account's Letterboxd username, or null when Letterboxd is not linked. */
export function letterboxdOf(session: UnseenSession): { username: string | null } | null {
  const identity = session.identities.find((i) => i.provider === "letterboxd");
  return identity ? { username: identity.provider === "letterboxd" ? identity.username ?? null : null } : null;
}

type Confirming = { kind: "unlink"; provider: Provider } | { kind: "delete" } | null;

/**
 * The Stremboxd Account, one for Stremboxd, Unseen and Traktboxd, as rows: Stremio and Nuvio linked or a way to
 * link them (`onLink`, its code shown by the page), Letterboxd linked or a way to link it, unlinking
 * (never the last way in), supporter access with the subscription portal, deletion and signing out.
 * Trakt has a row of its own when the account holds it, or when the site invites its members to
 * link it: it is linked and managed on the Traktboxd site, where the row leads, and it is no way
 * to sign in, so it is neither among the platforms above nor counted with them.
 * Every change shows here at once, without a reload.
 */
export function AccountPanel({
  session,
  stremboxdUsername,
  linking,
  onLink,
  onSession,
  onSignOut,
  onDeleted,
  notify,
}: {
  session: UnseenSession;
  /** The Letterboxd account signed in on Stremboxd in this browser, if any. */
  stremboxdUsername: string | null;
  /** The platform being linked now, if any. */
  linking: LinkPlatform | null;
  onLink: (platform: LinkPlatform) => void;
  /** The account after a change: a link may also merge two accounts. */
  onSession: (session: UnseenSession) => void;
  onSignOut: () => void;
  /** The account is gone, and its Unseen session with it. */
  onDeleted: () => void;
  notify: (message: string, tone: "error" | "success") => void;
}) {
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [busy, setBusy] = useState(false);

  const linked = (provider: Provider) => session.identities.find((identity) => identity.provider === provider);
  const onlyOne = session.identities.length <= 1;
  const hasStremio = Boolean(linked("stremio"));
  const trakt = traktOnAccount(session);
  const nameOf = (provider: Provider) => PROVIDERS.find((p) => p.provider === provider)!.name;
  const unlinkingName = confirming?.kind === "unlink" ? nameOf(confirming.provider) : "";

  const confirm = async () => {
    if (!confirming) return;
    setBusy(true);
    try {
      if (confirming.kind === "unlink") {
        onSession(await unlinkIdentity(confirming.provider));
        notify(`${nameOf(confirming.provider)} is unlinked.`, "success");
      } else {
        await deleteAccount();
        onDeleted();
      }
      setConfirming(null);
    } catch (error) {
      notify(accountChangeMessage(error instanceof UnseenAccountError ? error.code : null), "error");
    } finally {
      setBusy(false);
    }
  };

  const status = (provider: Provider) => {
    const identity = linked(provider);
    if (provider === "letterboxd") {
      const username = identity?.provider === "letterboxd" ? identity.username : undefined;
      if (identity) return username ? `Linked · @${username}` : "Linked";
    }
    return identity ? "Linked" : "Not linked";
  };

  const action = (provider: Provider, platform?: LinkPlatform) => {
    if (linked(provider)) {
      return onlyOne ? (
        <span className="text-[14px] text-dim">Your only way to sign in</span>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming({ kind: "unlink", provider })}
          disabled={busy || linking !== null}
          className={BUTTON}
        >
          Unlink
        </button>
      );
    }
    if (platform) {
      return (
        <button type="button" onClick={() => onLink(platform)} disabled={busy || linking !== null} className={BUTTON}>
          {linking === platform ? "Linking…" : "Link"}
        </button>
      );
    }
    return <LetterboxdSignIn stremboxdUsername={stremboxdUsername} linking onSession={onSession} notify={notify} buttonClassName={BUTTON} />;
  };

  return (
    <section aria-labelledby="stremboxd-account-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="stremboxd-account-title" className="text-[18px] font-medium text-foreground">
          Your account
        </h3>
        <button type="button" onClick={onSignOut} disabled={busy} className="link-quiet py-1 text-sm">
          Sign out
        </button>
      </div>
      <p className="mt-1 text-[14px] text-dim">
        One account for <span translate="no">Stremboxd</span>, <span translate="no">Unseen</span> and <span translate="no">Traktboxd</span>. Sign in with
        any account linked here.
      </p>

      <ul className="mt-4 space-y-2">
        {PROVIDERS.map(({ provider, name, platform }) => (
          <li key={provider} className={ROW}>
            <div className="min-w-0">
              <p className="text-[16px] font-medium text-foreground" translate="no">
                {name}
              </p>
              <p className="mt-0.5 text-[14px] text-dim">{status(provider)}</p>
            </div>
            {action(provider, platform)}
          </li>
        ))}
        {trakt && (
          <li className={ROW}>
            <div className="min-w-0">
              <p className="text-[16px] font-medium text-foreground" translate="no">
                Trakt
              </p>
              <p className="mt-0.5 text-[14px] text-dim">{trakt === "linked" ? "Linked" : "Not linked"} · not a way to sign in</p>
            </div>
            <a href={TRAKTBOXD_MEMBER_URL} className={BUTTON}>
              {trakt === "linked" ? "Manage on Traktboxd" : "Link on Traktboxd"}
            </a>
          </li>
        )}
        <li className={ROW}>
          <div className="min-w-0">
            <p className="text-[16px] font-medium text-foreground">{session.supporter ? "Supporter" : "Free"}</p>
            <p className="mt-0.5 text-[14px] text-dim">
              {session.supporter ? "Covers Stremboxd, Unseen and Traktboxd." : "Supporter access covers Stremboxd, Unseen and Traktboxd."}
            </p>
          </div>
          {session.supporter ? (
            <a href={PORTAL_URL} className={BUTTON}>
              Manage subscription
            </a>
          ) : (
            // eslint-disable-next-line @next/next/no-html-link-for-pages -- the home's panes follow the hash, which only a full load or a real hashchange updates
            <a href="/#supporter" className={BUTTON}>
              See what Supporter adds
            </a>
          )}
        </li>
      </ul>

      {/* Set apart from the account's rows by an outline instead of a fill; the confirmation carries the details. */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-control border border-line px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <h3 className="text-[16px] font-medium text-foreground">Delete your account</h3>
          <p className="mt-0.5 text-[14px] text-dim">
            {hasStremio && "Your Stremio addons are put back first. "}
            Linked accounts, settings, catalogs and library copies are erased, and the addon stops working.
          </p>
        </div>
        <button type="button" onClick={() => setConfirming({ kind: "delete" })} disabled={busy || linking !== null} className={BUTTON}>
          Delete account
        </button>
      </div>

      <ConfirmDialog
        open={confirming?.kind === "unlink"}
        title={`Unlink ${unlinkingName}?`}
        confirmLabel={`Unlink ${unlinkingName}`}
        busyLabel="Unlinking…"
        busy={busy}
        onConfirm={() => void confirm()}
        onClose={() => !busy && setConfirming(null)}
      >
        {confirming?.kind === "unlink" && <UnlinkEffects session={session} provider={confirming.provider} />}
      </ConfirmDialog>

      <ConfirmDialog
        open={confirming?.kind === "delete"}
        title="Delete your account?"
        confirmLabel="Delete my account"
        busyLabel="Deleting…"
        busy={busy}
        typeToConfirm="delete"
        onConfirm={() => void confirm()}
        onClose={() => !busy && setConfirming(null)}
      >
        <p>
          {hasStremio &&
            "Unseen first puts your Stremio addons back as they were; if that fails, nothing is deleted. If Stremio no longer lets Unseen in, the account is deleted anyway: remove and reinstall in Stremio the addons Unseen changed. "}
          Your linked accounts, settings, catalogs and library copies are deleted for good, and you&apos;re signed out.
        </p>
        {session.supporter ? (
          <p className="text-foreground">
            Your subscription is not cancelled. Cancel it first from the{" "}
            <a href={PORTAL_URL} className="link-quiet">
              subscription portal
            </a>
            : once the account is deleted, Stremboxd can no longer open it for you.
          </p>
        ) : (
          <p>This can&apos;t be undone.</p>
        )}
      </ConfirmDialog>
    </section>
  );
}
