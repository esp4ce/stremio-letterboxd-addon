"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import SiteHeader from "../components/SiteHeader";
import Footer from "../components/Footer";
import ConfirmDialog from "../components/ConfirmDialog";
import { ToastStack, useToasts } from "../components/Toasts";
import { PendingLinkCodePanel, usePlatformLink, type LinkPlatform } from "../components/usePlatformLink";
import { LetterboxdSignIn } from "../components/LetterboxdSignIn";
import { accountChangeMessage, deleteAccount, openAccount, PORTAL_URL, unlinkIdentity } from "../../lib/stremboxd-account";
import { unseenUrl } from "../../lib/sites";
import {
  readStremboxdLetterboxd,
  readUnseenSession,
  signOutOfUnseen,
  UnseenAccountError,
  type UnseenIdentity,
  type UnseenSession,
} from "../../lib/unseen-session";

type Provider = UnseenIdentity["provider"];

const PROVIDERS: ReadonlyArray<{ provider: Provider; name: string; platform?: LinkPlatform }> = [
  { provider: "letterboxd", name: "Letterboxd" },
  { provider: "stremio", name: "Stremio", platform: "Stremio" },
  { provider: "nuvio", name: "Nuvio", platform: "Nuvio" },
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

const NOTICE_MS = 6000;

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />
      <main id="main" className="mx-auto flex w-full max-w-[720px] flex-1 flex-col px-4 py-10 sm:px-6 sm:py-14">
        {children}
      </main>
      <Footer />
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="mt-6 rounded-card border border-line p-4 sm:p-5" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="text-[18px] font-medium text-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** "Cancel it yourself": nothing at Stremboxd ends a subscription. */
function SubscriptionReminder({ supporter }: { supporter: boolean }) {
  return (
    <p className="text-[14px] text-muted">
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
 * /account: the member's Stremboxd Account. Linked Identities (link, unlink), supporter access
 * with the subscription portal, and deletion. Signed in to Unseen with any identity, or with the
 * Letterboxd account signed in on Stremboxd (an Unseen session is then opened on it).
 */
export default function AccountPage() {
  const [state, setState] = useState<"loading" | "signed-out" | "ready" | "deleted">("loading");
  const [session, setSession] = useState<UnseenSession | null>(null);
  const [stremboxdUsername, setStremboxdUsername] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [busy, setBusy] = useState(false);
  const { toasts, show: showToast, dismiss: dismissToast } = useToasts();
  const notify = (message: string, tone: "error" | "success") => showToast(message, tone, NOTICE_MS);
  const { linking, pending, link: linkPlatform, cancel } = usePlatformLink({ onFailed: (message) => notify(message, "error") });

  useEffect(() => {
    let cancelled = false;
    Promise.all([openAccount().catch(() => null), readStremboxdLetterboxd()]).then(([opened, username]) => {
      if (cancelled) return;
      setSession(opened);
      setStremboxdUsername(username);
      setState(opened ? "ready" : "signed-out");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const onSession = (next: UnseenSession) => {
    setSession(next);
    setState("ready");
  };

  const link = async (platform: LinkPlatform) => {
    if (!(await linkPlatform(platform))) return;
    // Linking may have merged accounts, or signed in to the one that holds this platform account.
    const next = await readUnseenSession().catch(() => null);
    if (next) onSession(next);
    notify(`${platform} is linked.`, "success");
  };

  const confirm = async () => {
    if (!confirming) return;
    setBusy(true);
    try {
      if (confirming.kind === "unlink") {
        onSession(await unlinkIdentity(confirming.provider));
        notify(`${PROVIDERS.find((p) => p.provider === confirming.provider)!.name} is unlinked.`, "success");
      } else {
        await deleteAccount();
        setSession(null);
        setState("deleted");
      }
      setConfirming(null);
    } catch (error) {
      notify(accountChangeMessage(error instanceof UnseenAccountError ? error.code : null), "error");
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    try {
      await signOutOfUnseen();
      setSession(null);
      setState("signed-out");
    } catch {
      notify("Signing out failed. Try again in a moment.", "error");
    }
  };

  if (state === "loading") {
    return (
      <Frame>
        <p className="py-10 text-center text-[16px] text-muted" role="status">
          Loading…
        </p>
      </Frame>
    );
  }

  if (state === "deleted") {
    return (
      <Frame>
        <h1 className="text-[28px] font-medium leading-[1.08] tracking-[-0.035em] sm:text-[40px]">Your account is deleted.</h1>
        <p className="mt-4 text-[16px] text-muted" role="status">
          Everything Stremboxd kept for you is gone. You can remove the Stremboxd addon from Stremio.
        </p>
        <p className="mt-8">
          <Link href="/" className="link-quiet py-2 text-[14px]">
            Back to Stremboxd
          </Link>
        </p>
      </Frame>
    );
  }

  if (state === "signed-out" || !session) {
    return (
      <Frame>
        <h1 className="text-[28px] font-medium leading-[1.08] tracking-[-0.035em] sm:text-[40px]">Your account</h1>
        <p className="mt-4 text-[16px] text-muted">Sign in to manage your Stremboxd account.</p>
        <div className="mt-6">
          <LetterboxdSignIn stremboxdUsername={stremboxdUsername} linking={false} onSession={onSession} notify={notify} />
        </div>
        <p className="mt-6 text-[14px] text-dim">
          Signed up with Stremio or Nuvio?{" "}
          <a href={unseenUrl("/configure")} className="link-quiet">
            Sign in from Unseen
          </a>
          .
        </p>
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </Frame>
    );
  }

  const linked = (provider: Provider) => session.identities.find((identity) => identity.provider === provider);
  const onlyOne = session.identities.length <= 1;
  const hasStremio = Boolean(linked("stremio"));
  const unlinkingName = confirming?.kind === "unlink" ? PROVIDERS.find((p) => p.provider === confirming.provider)!.name : "";

  return (
    <Frame>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-[28px] font-medium leading-[1.08] tracking-[-0.035em] sm:text-[40px]">Your account</h1>
        <button type="button" onClick={() => void signOut()} className="link-quiet py-1 text-sm">
          Sign out
        </button>
      </div>
      <p className="mt-3 text-[16px] text-muted">One account for Stremboxd and Unseen. Sign in with any account linked here.</p>

      <Section id="identities" title="Linked accounts">
        <ul className="mt-3 divide-y divide-line">
          {PROVIDERS.map(({ provider, name, platform }) => {
            const identity = linked(provider);
            const username = identity?.provider === "letterboxd" ? identity.username : undefined;
            return (
              <li key={provider} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-[14px] text-foreground">
                  {name}
                  {username && <span className="text-dim"> · @{username}</span>}
                  <span className="text-dim"> · {identity ? "linked" : "not linked"}</span>
                </span>
                {identity ? (
                  onlyOne ? (
                    <span className="text-[14px] text-dim">
                      Your only sign-in.{" "}
                      <a href="#delete" className="link-quiet">
                        Delete the account instead
                      </a>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirming({ kind: "unlink", provider })}
                      disabled={busy || linking !== null}
                      className="btn btn-ghost btn-sm w-full sm:w-auto"
                    >
                      Unlink
                    </button>
                  )
                ) : platform ? (
                  <button
                    type="button"
                    onClick={() => void link(platform)}
                    disabled={busy || linking !== null}
                    className="btn btn-ghost btn-sm w-full sm:w-auto"
                  >
                    {linking === platform ? "Getting a code…" : `Link ${name}`}
                  </button>
                ) : (
                  <LetterboxdSignIn stremboxdUsername={stremboxdUsername} linking onSession={onSession} notify={notify} />
                )}
              </li>
            );
          })}
        </ul>
        {pending && (
          <div className="mt-3">
            <PendingLinkCodePanel pending={pending} onCancel={cancel} />
          </div>
        )}
      </Section>

      <Section id="supporter" title="Supporter access">
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[14px] text-foreground">
            {session.supporter ? "Supporter" : "Free"}
            <span className="text-dim">
              {session.supporter ? " · covers Stremboxd and Unseen" : " · Supporter access covers Stremboxd and Unseen"}
            </span>
          </p>
          {session.supporter ? (
            <a href={PORTAL_URL} className="btn btn-ghost btn-sm w-full sm:w-auto">
              Manage subscription
            </a>
          ) : (
            <Link href="/#supporter" className="link-quiet py-1 text-sm">
              See what Supporter adds
            </Link>
          )}
        </div>
        <div className="mt-3">
          <SubscriptionReminder supporter={session.supporter} />
        </div>
      </Section>

      <Section id="delete" title="Delete your account">
        <p className="mt-3 text-[14px] text-muted">
          {hasStremio && "Unseen first puts your Stremio addons back as they were. "}
          Everything Stremboxd keeps for you is deleted: linked accounts, settings, catalogs and library copies. The Stremboxd addon
          stops working wherever it is installed.
        </p>
        <div className="mt-3">
          <SubscriptionReminder supporter={session.supporter} />
        </div>
        <button type="button" onClick={() => setConfirming({ kind: "delete" })} disabled={busy || linking !== null} className="btn btn-ghost mt-4 w-full sm:w-auto">
          Delete account…
        </button>
      </Section>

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

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </Frame>
  );
}
