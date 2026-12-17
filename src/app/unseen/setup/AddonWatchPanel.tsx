"use client";

import { useEffect, useState } from "react";
import type { ToastItem } from "../../components/Toasts";
import { Toggle } from "../../configure/components/primitives";
import {
  readAddonWatch,
  restoreUnmanagedAddon,
  saveAddonWatchSettings,
  type AddonWatch,
  type AddonWatchReason,
  type UnseenToken,
} from "../../../lib/unseen-addons";

/** How long a message from this section stays on screen. */
const NOTICE_MS = 6000;

/** What Unseen did on its own, in plain words. */
const REASONS: Record<AddonWatchReason, string> = {
  reinstalled: "Stremio reinstalled it: filtering put back",
  reconfigured: "You reinstalled it with a new configuration: Unseen now follows the new one",
  "new-addon": "New addon: filtered automatically",
  unmanaged: "You removed its Unseen version: no longer managed",
};

const FILTER_NEW = "Filter new addons automatically";

/**
 * Unseen keeping the member's addons in step: "Filter new addons automatically", the addons whose
 * Unseen version they removed in Stremio (each with a Restore of its own), and what Unseen changed
 * on its own. The final screens come with esp4ce/unseen-core#32; this is the minimal control.
 * `refreshKey` changes whenever Unseen wrote elsewhere on the page; `onChanged` runs after a Restore here.
 */
export function AddonWatchPanel({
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
  const [watch, setWatch] = useState<AddonWatch | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    readAddonWatch(token)
      .then((read) => !cancelled && setWatch(read))
      .catch(() => !cancelled && setWatch(null));
    return () => {
      cancelled = true;
    };
  }, [token, refreshKey]);

  if (!watch) return null;

  const toggleFilterNew = async () => {
    const before = watch;
    setWatch({ ...watch, filterNewAddons: !watch.filterNewAddons });
    setBusy(true);
    try {
      setWatch(await saveAddonWatchSettings(token, !before.filterNewAddons));
      notify("Saved.", "success", NOTICE_MS);
    } catch {
      setWatch(before);
      notify("Your setting could not be saved. Try again shortly.", "error", NOTICE_MS);
    } finally {
      setBusy(false);
    }
  };

  const restore = async (addon: { manifestId: string; name: string }) => {
    setBusy(true);
    try {
      await restoreUnmanagedAddon(token, addon.manifestId);
      notify(`${addon.name} is back as it was before Unseen — restart Stremio or refresh its home`, "success", NOTICE_MS);
      onChanged();
    } catch {
      notify(`${addon.name} could not be restored. Nothing was changed; try again.`, "error", NOTICE_MS);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-8" aria-labelledby="unseen-watch-title" aria-busy={busy}>
      <h2 id="unseen-watch-title" className="text-[18px] font-medium tracking-[-0.02em]">
        Keeping your addons in step
      </h2>
      <ul className="mt-3 space-y-2">
        <li className="flex items-center justify-between gap-4 rounded-control bg-raised px-4 py-3">
          <div className="min-w-0">
            <p className="text-[15px]">{FILTER_NEW}</p>
            <p className="mt-0.5 text-[13px] text-dim">
              A catalog addon you install later is filtered too, within your free catalogs. Unseen checks within 15 minutes of
              you browsing your catalogs.
            </p>
          </div>
          <Toggle enabled={watch.filterNewAddons} onToggle={busy ? () => {} : toggleFilterNew} label={FILTER_NEW} />
        </li>
        {watch.unmanaged.map((addon) => (
          <li key={addon.manifestId} className="flex items-center justify-between gap-4 rounded-control bg-raised px-4 py-3">
            <p className="min-w-0 text-[15px]">{addon.name || "An addon"} is no longer managed by Unseen.</p>
            <button type="button" className="btn btn-ghost shrink-0" disabled={busy} onClick={() => void restore(addon)}>
              Put {addon.name || "it"} back as before
            </button>
          </li>
        ))}
      </ul>
      {watch.journal.length > 0 && (
        <ol className="mt-4 flex flex-col gap-1 text-[14px]" aria-label="What Unseen changed on its own">
          {watch.journal.map((line, i) => (
            <li key={`${line.at}-${i}`} className="flex flex-wrap gap-x-3">
              <time dateTime={line.at} className="text-dim">
                {new Date(line.at).toLocaleString()}
              </time>
              <span>{line.name || line.manifestId}</span>
              <span className="text-muted">{REASONS[line.reason]}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
