"use client";

import { useState, type ReactNode } from "react";
import ConfirmDialog from "./ConfirmDialog";
import { LetterboxdSignIn } from "./LetterboxdSignIn";
import { accountChangeMessage, deleteAccount, PORTAL_URL, unlinkIdentity } from "../../lib/stremboxd-account";
import { UnseenAccountError, type UnseenIdentity, type UnseenSession } from "../../lib/unseen-session";
import type { LinkPlatform } from "./usePlatformLink";

/*
 * The Accounts tab of the settings, the same on Stremboxd and on Unseen: this file is copied
 * as it is between the two sites (stremio-letterboxd-addons and unseen-core/web), like
 * SupporterOffer. Change both.
 */

type Provider = UnseenIdentity["provider"];

const PROVIDERS: ReadonlyArray<{ provider: Provider; name: string; platform?: LinkPlatform }> = [
  { provider: "stremio", name: "Stremio", platform: "Stremio" },
  { provider: "nuvio", name: "Nuvio", platform: "Nuvio" },
  { provider: "letterboxd", name: "Letterboxd" },
];

/** What unlinking each platform does, said before the member confirms. */
const UNLINK_EFFECTS: Record<Provider, ReactNode> = {
  letterboxd: (
    <>
      <p>Your Letterboxd account is unlinked and the access Stremboxd kept for it is erased.</p>
      <p>
        The Stremboxd addon installed in Stremio stops serving your Letterboxd catalogs until you link a Letterboxd account again. Your
        account, its settings and your supporter access stay.
      </p>
    </>
  ),
  stremio: (
    <>
      <p>Unseen first puts your Stremio addons back exactly as they were before it (Restore), then forgets your Stremio access and its copy of your library.</p>
      <p>
        If the Restore fails, nothing is unlinked. If Stremio no longer lets Unseen in, Stremio is unlinked anyway and the addons Unseen
        changed (&quot;· Unseen&quot; ones included) show nothing: remove and reinstall them in Stremio, or link Stremio again in Unseen
        first to have them put back.
      </p>
    </>
  ),
  nuvio: (
    <>
      <p>Unseen first puts back the addons, names and home rows it changed in Nuvio (Restore), then signs out of Nuvio and forgets your Nuvio access.</p>
      <p>If the Restore fails, nothing is unlinked.</p>
    </>
  ),
};

const ROW = "flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-control bg-raised px-4 py-3.5";

/** The account's Letterboxd username, or null when Letterboxd is not linked. */
export function letterboxdOf(session: UnseenSession): { username: string | null } | null {
  const identity = session.identities.find((i) => i.provider === "letterboxd");
  return identity ? { username: identity.provider === "letterboxd" ? identity.username ?? null : null } : null;
}

/** "Cancel it yourself": nothing at Stremboxd ends a subscription. */
function SubscriptionReminder({ supporter }: { supporter: boolean }) {
  return (
    <p className="text-[14px] text-dim">
      A subscription doesn&apos;t end on its own, and Stremboxd never cancels it for you: neither unlinking an account nor deleting
      yours stops it.
      {supporter && (
        <>
          {" "}Cancel it yourself from the{" "}
          <a href={PORTAL_URL} className="link-quiet">
            subscription portal
          </a>
          .
        </>
      )}
    </p>
  );
}

type Confirming = { kind: "unlink"; provider: Provider } | { kind: "delete" } | null;

/**
 * The Stremboxd Account, one for Stremboxd and Unseen, as rows: Stremio and Nuvio linked or a way to
 * link them (`onLink`, its code shown by the page), Letterboxd linked or a way to link it, unlinking
 * (never the last way in), supporter access with the subscription portal, deletion and signing out.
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
  letterboxdNote,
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
  /** A line under Letterboxd while it is not linked. */
  letterboxdNote?: ReactNode;
}) {
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [busy, setBusy] = useState(false);

  const linked = (provider: Provider) => session.identities.find((identity) => identity.provider === provider);
  const onlyOne = session.identities.length <= 1;
  const hasStremio = Boolean(linked("stremio"));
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
      return (
        <>
          Needed for your Letterboxd catalogs, and to count your Letterboxd films as seen.
          {letterboxdNote}
        </>
      );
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
          className="btn btn-ghost btn-sm shrink-0"
        >
          Unlink
        </button>
      );
    }
    if (platform) {
      return (
        <button type="button" onClick={() => onLink(platform)} disabled={busy || linking !== null} className="btn btn-ghost btn-sm shrink-0">
          {linking === platform ? "Linking…" : "Link"}
        </button>
      );
    }
    return <LetterboxdSignIn stremboxdUsername={stremboxdUsername} linking onSession={onSession} notify={notify} />;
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
        One account for <span translate="no">Stremboxd</span> and <span translate="no">Unseen</span>. Sign in with any account linked
        here.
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
        <li className={ROW}>
          <div className="min-w-0">
            <p className="text-[16px] font-medium text-foreground">{session.supporter ? "Supporter" : "Free"}</p>
            <p className="mt-0.5 text-[14px] text-dim">
              {session.supporter ? "Covers Stremboxd and Unseen." : "Supporter access covers Stremboxd and Unseen."}
            </p>
          </div>
          {session.supporter ? (
            <a href={PORTAL_URL} className="btn btn-ghost btn-sm shrink-0">
              Manage subscription
            </a>
          ) : (
            // eslint-disable-next-line @next/next/no-html-link-for-pages -- the home's panes follow the hash, which only a full load or a real hashchange updates
            <a href="/#supporter" className="btn btn-ghost btn-sm shrink-0">
              See what Supporter adds
            </a>
          )}
        </li>
      </ul>
      <div className="mt-3">
        <SubscriptionReminder supporter={session.supporter} />
      </div>

      <div className="mt-8 border-t border-line pt-6">
        <h3 className="text-[16px] font-medium text-foreground">Delete your account</h3>
        <p className="mt-1 text-[14px] text-dim">
          {hasStremio && "Unseen first puts your Stremio addons back as they were. "}
          Everything Stremboxd keeps for you is deleted: linked accounts, settings, catalogs and library copies. The Stremboxd addon
          stops working wherever it is installed.
        </p>
        <button
          type="button"
          onClick={() => setConfirming({ kind: "delete" })}
          disabled={busy || linking !== null}
          className="btn btn-ghost btn-sm mt-4"
        >
          Delete account…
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
        {confirming?.kind === "unlink" && UNLINK_EFFECTS[confirming.provider]}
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
