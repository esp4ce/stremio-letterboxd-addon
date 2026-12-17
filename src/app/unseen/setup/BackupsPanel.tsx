"use client";

import { useEffect, useState } from "react";
import type { ToastItem } from "../../components/Toasts";
import { listAddonBackups, restoreAddons, undoLastWrite, type AddonBackup, type UnseenToken } from "../../../lib/unseen-addons";

const REFRESH_HINT = "restart Stremio or refresh its home";

const MESSAGES = {
  undone: `Undone — ${REFRESH_HINT}`,
  "addons-changed": "Your addons changed in Stremio since, so Undo would overwrite them. Use Restore instead.",
  "nothing-to-undo": "Nothing left to undo.",
  restored: `Restored — ${REFRESH_HINT}`,
  "nothing-to-restore": "No addon is filtered by Unseen: nothing to restore.",
} as const;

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
 * The copies of the member's addon list the relay saved before each write, with Undo (the last
 * write) and Restore (everything back as before Unseen, addons installed since kept).
 * `refreshKey` changes whenever Unseen wrote elsewhere on the page; `onChanged` runs after a write here.
 * Outcomes are shown as the page's toasts, through `notify`.
 */
export function BackupsPanel({
  token,
  refreshKey,
  onChanged,
  notify,
}: {
  token: UnseenToken;
  refreshKey: number;
  onChanged: () => void;
  notify: (message: string, tone: ToastItem["tone"], durationMs: number) => void;
}) {
  const [backups, setBackups] = useState<AddonBackup[] | null>(null);
  const [busy, setBusy] = useState(false);
  // Tied to the refreshKey it was set under: a write made elsewhere on the page makes it out of date.
  const [confirmingAt, setConfirmingAt] = useState<number | null>(null);
  const confirmingRestore = confirmingAt === refreshKey;
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let cancelled = false;
    listAddonBackups(token)
      .then((list) => !cancelled && setBackups(list))
      .catch(() => !cancelled && setBackups(null));
    return () => {
      cancelled = true;
    };
  }, [token, refreshKey, reloads]);


  const run = async (action: () => Promise<keyof typeof MESSAGES>) => {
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
    <section className="mt-12 border-t border-line-strong pt-8" aria-labelledby="backups-title">
      <h2 id="backups-title" className="text-[20px] font-medium">
        Backups
      </h2>
      <p className="mt-2 text-[15px] text-muted">A copy of your addon list is saved before every change Unseen makes.</p>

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
          disabled={busy || !backups?.length}
          onClick={() => run(() => undoLastWrite(token))}
        >
          Undo last change
        </button>
        {confirmingRestore ? (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(() => restoreAddons(token))}>
            Put every addon back as before Unseen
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
