"use client";

import { useEffect, useRef, useState } from "react";
import { AccountPanel } from "../../components/AccountPanel";
import { LetterboxdSignIn } from "../../components/LetterboxdSignIn";
import { PendingLinkCodePanel, usePlatformLink, type LinkPlatform } from "../../components/usePlatformLink";
import { openAccount } from "../../../lib/stremboxd-account";
import { unseenUrl } from "../../../lib/sites";
import { stremioSyncsThroughAccount } from "../../../lib/player-sync";
import { readStremboxdLetterboxd, readUnseenSession, signOutOfUnseen, type UnseenSession } from "../../../lib/unseen-session";

type Notify = (message: string, tone: "error" | "success") => void;

/**
 * The Stremboxd Account behind the Accounts tab, read the first time the tab opens and kept while
 * the settings stay open, so a link waiting for its code survives a trip to another tab. Before
 * that, a plain read of the session (it links nothing) tells the summary whether Stremio syncs
 * through the account.
 */
export function useStremboxdAccount({ active, notify }: { active: boolean; notify: Notify }) {
  const [state, setState] = useState<"idle" | "loading" | "ready" | "signed-out">("idle");
  const [session, setSession] = useState<UnseenSession | null>(null);
  const [stremboxdUsername, setStremboxdUsername] = useState<string | null>(null);
  const [glimpse, setGlimpse] = useState<UnseenSession | null>(null);
  const started = useRef(false);
  const platformLink = usePlatformLink({ onFailed: (message) => notify(message, "error") });

  useEffect(() => {
    let cancelled = false;
    void readUnseenSession()
      .catch(() => null)
      .then((read) => {
        if (!cancelled) setGlimpse(read);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!active || started.current) return;
    started.current = true;
    let cancelled = false;
    let finished = false;
    // Deferred: the first read sets state, which must not happen synchronously inside an effect.
    const timer = window.setTimeout(() => {
      setState("loading");
      void Promise.all([openAccount().catch(() => null), readStremboxdLetterboxd()]).then(([opened, username]) => {
        if (cancelled) return;
        finished = true;
        setSession(opened);
        setStremboxdUsername(username);
        setState(opened ? "ready" : "signed-out");
      });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      // Left before the account was read (another tab, or a dev double-mount): read it next time.
      if (!finished) started.current = false;
    };
  }, [active]);

  const onSession = (next: UnseenSession) => {
    setSession(next);
    setState("ready");
  };

  const link = async (platform: LinkPlatform) => {
    if (!(await platformLink.link(platform))) return;
    // Linking may have merged accounts, or signed in to the one that holds this platform account.
    const next = await readUnseenSession().catch(() => null);
    if (next) onSession(next);
    notify(`${platform} is linked.`, "success");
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

  const forget = () => {
    setSession(null);
    setState("signed-out");
  };

  const { linking, pending, cancel } = platformLink;
  // Once the tab has read the account, it is the truth, links and unlinks included.
  const known = state === "ready" || state === "signed-out" ? session : glimpse;
  const stremioOnAccount = stremioSyncsThroughAccount(known);
  return { state, session, stremboxdUsername, onSession, link, signOut, forget, linking, pending, cancel, stremioOnAccount };
}

export type StremboxdAccount = ReturnType<typeof useStremboxdAccount>;

/**
 * The top of the Accounts tab: the Stremboxd Account, the same panel as on Unseen. Signed out, the
 * ways in: the Letterboxd account signed in on Stremboxd, another one, or Unseen for an account
 * without Letterboxd.
 */
export function AccountSection({ account, notify, onDeleted }: { account: StremboxdAccount; notify: Notify; onDeleted: () => void }) {
  if (account.state === "idle" || account.state === "loading") {
    return (
      <p className="py-6 text-[14px] text-dim" role="status">
        Loading your account…
      </p>
    );
  }

  if (account.state === "signed-out" || !account.session) {
    return (
      <section aria-labelledby="stremboxd-account-title">
        <h3 id="stremboxd-account-title" className="text-[18px] font-medium text-foreground">
          Your account
        </h3>
        <p className="mt-1 text-[14px] text-dim">
          One account for <span translate="no">Stremboxd</span> and <span translate="no">Unseen</span>. Sign in to manage it.
        </p>
        <div className="mt-4">
          <LetterboxdSignIn stremboxdUsername={account.stremboxdUsername} linking={false} onSession={account.onSession} notify={notify} />
        </div>
        <p className="mt-4 text-[14px] text-dim">
          Signed up with Stremio or Nuvio?{" "}
          <a href={unseenUrl("/configure?section=accounts")} className="link-quiet">
            Sign in from <span translate="no">Unseen</span>
          </a>
          .
        </p>
      </section>
    );
  }

  return (
    <>
      <AccountPanel
        session={account.session}
        stremboxdUsername={account.stremboxdUsername}
        linking={account.linking}
        onLink={(platform) => void account.link(platform)}
        onSession={account.onSession}
        onSignOut={() => void account.signOut()}
        onDeleted={() => {
          account.forget();
          onDeleted();
        }}
        notify={notify}
      />
      {account.pending && (
        <div className="mt-4">
          <PendingLinkCodePanel pending={account.pending} onCancel={account.cancel} />
        </div>
      )}
    </>
  );
}
