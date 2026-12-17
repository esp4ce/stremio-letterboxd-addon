"use client";

import { useEffect, useState } from "react";
import type { ToastItem } from "../../components/Toasts";
import { listAddonBackups, restoreAddons, undoLastWrite, type AddonBackup, type UnseenToken } from "../../../lib/unseen-addons";
import { undoButtonOf } from "../../../lib/unseen-backups";

type Platform = "Stremio" | "Nuvio";
type Outcome = "undone" | "addons-changed" | "nothing-to-undo" | "restored" | "nothing-to-restore";

const messagesFor = (platform: Platform): Record<Outcome, string> => {
  const refreshHint = `Restart ${platform} or refresh its home.`;
  return {
    undone: `Undone. ${refreshHint}`,
    "addons-changed": `Your addons changed in ${platform} since, so Undo would overwrite them. Use Restore instead.`,
    "nothing-to-undo": "Nothing left to undo.",
    restored: `Restored. ${refreshHint}`,
    "nothing-to-restore": platform === "Nuvio" ? "Unseen changed nothing in your Nuvio: nothing to restore." : "No addon is filtered by Unseen: nothing to restore.",
  };
};

type Backup = Pick<AddonBackup, "id" | "takenAt" | "addonCount"> & { before: keyof typeof BEFORE };

/** Where the backups come from: the member's Stremio by default. */
export interface BackupsSource {
  /** The copies, newest first, and the one Undo would put back (null when no change of the member's is left). */
  list: (token: UnseenToken) => Promise<{ backups: Backup[]; undo: Backup | null }>;
  undo: (token: UnseenToken) => Promise<"undone" | "addons-changed" | "nothing-to-undo">;
  restore: (token: UnseenToken) => Promise<"restored" | "nothing-to-restore">;
}

const STREMIO_BACKUPS: BackupsSource = { list: listAddonBackups, undo: undoLastWrite, restore: restoreAddons };

/** How long a message from this section stays on screen. */
const NOTICE_MS = 6000;

const BEFORE = {
  apply: "Before Apply",
  restore: "Before Restore",
  "auto-sync": "Before Auto-sync",
  watcher: "Before Unseen kept your addons in step",
  "restore-addon": "Before restoring one addon",
} as const;

/**
 * The copies of the member's addon list the relay saved before each write, with Undo (the
 * member's last change, named by its time; never a write Unseen made on its own) and Restore
 * (everything back as before Unseen, addons installed since kept).
 * `refreshKey` changes whenever Unseen wrote elsewhere on the page; `onChanged` runs after a write here.
 * Outcomes are shown as the page's toasts, through `notify`.
 */
export function BackupsPanel({
  token,
  refreshKey,
  onChanged,
  notify,
  platform = "Stremio",
  source = STREMIO_BACKUPS,
}: {
  token: UnseenToken;
  refreshKey: number;
  onChanged: () => void;
  notify: (message: string, tone: ToastItem["tone"], durationMs: number) => void;
  platform?: Platform;
  source?: BackupsSource;
}) {
  const MESSAGES = messagesFor(platform);
  const titleId = `backups-title-${platform.toLowerCase()}`;
  const [view, setView] = useState<Awaited<ReturnType<BackupsSource["list"]>> | null>(null);
  const backups = view?.backups ?? null;
  const undoButton = undoButtonOf(view?.undo ?? null, new Date());
  const [busy, setBusy] = useState(false);
  // Tied to the refreshKey it was set under: a write made elsewhere on the page makes it out of date.
  const [confirmingAt, setConfirmingAt] = useState<number | null>(null);
  const confirmingRestore = confirmingAt === refreshKey;
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let cancelled = false;
    source
      .list(token)
      .then((list) => !cancelled && setView(list))
      .catch(() => !cancelled && setView(null));
    return () => {
      cancelled = true;
    };
  }, [token, refreshKey, reloads, source]);


  const run = async (action: () => Promise<Outcome>) => {
    setBusy(true);
    setConfirmingAt(null);
    try {
      const outcome = await action();
      const tone = outcome === "addons-changed" ? "error" : outcome === "undone" || outcome === "restored" ? "success" : "upsell";
      notify(MESSAGES[outcome], tone, NOTICE_MS);
      if (outcome === "undone" || outcome === "restored") onChanged();
    } catch {
      notify("Your addons could not be updated. Nothing was changed; try again.", "error", NOTICE_MS);
    } finally {
      setBusy(false);
      setReloads((n) => n + 1);
    }
  };

  return (
    <section aria-labelledby={titleId}>
      <h3 id={titleId} className="text-[18px] font-medium text-foreground">
        Backups
      </h3>
      <p className="mt-1 text-[14px] text-dim">
        {platform === "Nuvio"
          ? "A copy of your Nuvio addon list and home rows is saved before every change Unseen makes."
          : "A copy of your addon list is saved before every change Unseen makes."}
      </p>

      {backups === null ? (
        <p className="mt-4 text-[14px] text-dim">Backups could not be read.</p>
      ) : backups.length === 0 ? (
        <p className="mt-4 text-[14px] text-dim">No change yet.</p>
      ) : (
        <ol className="mt-4 flex flex-col gap-1 text-[15px]">
          {backups.map((backup) => (
            <li key={backup.id} className="flex gap-3">
              <time dateTime={backup.takenAt}>{new Date(backup.takenAt).toLocaleString()}</time>
              <span className="text-muted">{BEFORE[backup.before]}</span>
              <span className="ml-auto text-dim">{backup.addonCount} addons</span>
            </li>
          ))}
        </ol>
      )}

      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy || undoButton.disabled}
          onClick={() => run(() => source.undo(token))}
        >
          {undoButton.label}
        </button>
        {confirmingRestore ? (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(() => source.restore(token))}>
            {platform === "Nuvio" ? "Put every addon and home row back as before Unseen" : "Put every addon back as before Unseen"}
          </button>
        ) : (
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setConfirmingAt(refreshKey)}>
            Restore
          </button>
        )}
      </div>
    </section>
  );
}
