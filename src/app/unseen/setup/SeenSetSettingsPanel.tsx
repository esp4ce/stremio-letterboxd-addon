"use client";

import { useEffect, useState } from "react";
import type { ToastItem } from "../../components/Toasts";
import { Toggle } from "../../configure/components/primitives";
import { readSeenSetSettings, saveSeenSetSettings, type SeenSetSettings, type UnseenToken } from "../../../lib/unseen-addons";

/** How long a message from this section stays on screen. */
const NOTICE_MS = 6000;

/**
 * The member's Seen Set settings: also hide started films, and when a series is hidden. Each change
 * is saved at once on the relay and needs no Apply: catalogs follow from the next one Stremio loads.
 * The final screens come with esp4ce/unseen-core#32; this is the minimal control.
 */
export function SeenSetSettingsPanel({
  token,
  notify,
}: {
  token: UnseenToken;
  notify: (message: string, tone: ToastItem["tone"], durationMs: number) => void;
}) {
  const [settings, setSettings] = useState<SeenSetSettings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    readSeenSetSettings(token)
      .then((read) => !cancelled && setSettings(read))
      .catch(() => !cancelled && setSettings(null));
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (!settings) return null;

  const change = async (next: SeenSetSettings) => {
    const before = settings;
    setSettings(next);
    setSaving(true);
    try {
      setSettings(await saveSeenSetSettings(token, next));
      notify("Saved — your catalogs follow within a minute.", "success", NOTICE_MS);
    } catch {
      setSettings(before);
      notify("Your setting could not be saved. Try again shortly.", "error", NOTICE_MS);
    } finally {
      setSaving(false);
    }
  };

  const rows = [
    {
      label: "Also hide started films",
      hint: "A film played for 10 minutes or more counts as seen.",
      enabled: settings.hideStartedFilms,
      toggle: () => change({ ...settings, hideStartedFilms: !settings.hideStartedFilms }),
    },
    {
      label: "Hide a series once started",
      hint: "Off: a series hides once every aired episode is watched, and comes back when a new one airs.",
      enabled: settings.hideSeries === "started",
      toggle: () => change({ ...settings, hideSeries: settings.hideSeries === "started" ? "finished" : "started" }),
    },
  ];

  return (
    <section className="mt-8" aria-labelledby="unseen-settings-title" aria-busy={saving}>
      <h2 id="unseen-settings-title" className="text-[18px] font-medium tracking-[-0.02em]">
        What counts as seen
      </h2>
      <ul className="mt-3 space-y-2">
        {rows.map((row) => (
          <li key={row.label} className="flex items-center justify-between gap-4 rounded-control bg-raised px-4 py-3">
            <div className="min-w-0">
              <p className="text-[15px]">{row.label}</p>
              <p className="mt-0.5 text-[13px] text-dim">{row.hint}</p>
            </div>
            <Toggle enabled={row.enabled} onToggle={saving ? () => {} : row.toggle} label={row.label} />
          </li>
        ))}
      </ul>
    </section>
  );
}
