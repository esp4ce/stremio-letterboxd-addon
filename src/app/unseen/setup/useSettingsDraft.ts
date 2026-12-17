"use client";

import { useEffect, useState } from "react";
import { readAddonWatch, readSeenSetSettings, UnseenRequestError, type UnseenToken } from "../../../lib/unseen-addons";
import { saveSettingsDraft, settingsChanged, type SettingsDraft } from "../../../lib/unseen-settings-draft";

/** Why the settings were not saved, in the member's words; the backend's code says which. */
export function settingsRefusalOf(error: unknown): string {
  const code = error instanceof UnseenRequestError ? error.code : null;
  if (code === "NOT_SUPPORTER") return "Adding Letterboxd needs supporter access. Nothing was changed.";
  if (code === "LETTERBOXD_NOT_LINKED") return "Link Letterboxd on your account first. Nothing was changed.";
  if (code === "SUPPORTER_ACCESS_UNKNOWN") return "Your supporter access couldn't be checked. Nothing was changed; try again in a moment.";
  return "Your settings could not be saved. Nothing was changed; try again shortly.";
}

/**
 * The Settings tab's switches, held by the page: a switch moves the draft, and the side panel's
 * Apply saves it before writing the addons. Nothing is read while `enabled` is false (Stremio not linked).
 */
export function useSettingsDraft(token: UnseenToken, enabled: boolean) {
  const [saved, setSaved] = useState<SettingsDraft | null>(null);
  const [draft, setDraft] = useState<SettingsDraft | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    Promise.all([readSeenSetSettings(token), readAddonWatch(token)])
      .then(([seenSet, watch]) => {
        if (cancelled) return;
        const read = { seenSet, filterNewAddons: watch.filterNewAddons };
        setSaved(read);
        setDraft(read);
      })
      .catch(() => {
        if (cancelled) return;
        setSaved(null);
        setDraft(null);
      });
    return () => {
      cancelled = true;
    };
  }, [token, enabled]);

  const changed = saved !== null && draft !== null && settingsChanged(saved, draft);

  return {
    draft,
    changed,
    saving,
    /** Moves the draft; ignored while saving. */
    edit: (next: SettingsDraft) => !saving && setDraft(next),
    /** Saves what changed; a refusal throws and keeps the draft as the member left it. */
    save: async () => {
      if (!saved || !draft || !changed) return;
      setSaving(true);
      try {
        const now = await saveSettingsDraft(token, saved, draft);
        setSaved(now);
        setDraft(now);
      } finally {
        setSaving(false);
      }
    },
  };
}
