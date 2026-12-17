import { saveAddonWatchSettings, saveSeenSetSettings, type SeenSetSettings, type UnseenToken } from "./unseen-addons";

/**
 * The Settings tab of Unseen's /configure as the member edits it: the Seen Set settings and
 * "Filter new addons automatically". A switch only moves the draft; Apply saves it.
 */
export interface SettingsDraft {
  seenSet: SeenSetSettings;
  filterNewAddons: boolean;
}

function seenSetChanged(saved: SeenSetSettings, draft: SeenSetSettings): boolean {
  return (
    saved.hideStartedFilms !== draft.hideStartedFilms ||
    saved.hideSeries !== draft.hideSeries ||
    (saved.addLetterboxd ?? false) !== (draft.addLetterboxd ?? false)
  );
}

/** True when the draft differs from what was saved: Apply has something to save. */
export function settingsChanged(saved: SettingsDraft, draft: SettingsDraft): boolean {
  return seenSetChanged(saved.seenSet, draft.seenSet) || saved.filterNewAddons !== draft.filterNewAddons;
}

/**
 * Saves what changed in the draft, the Seen Set settings first, and answers with what is saved.
 * A refused save throws the backend's error and saves nothing after it.
 */
export async function saveSettingsDraft(token: UnseenToken, saved: SettingsDraft, draft: SettingsDraft): Promise<SettingsDraft> {
  const seenSet = seenSetChanged(saved.seenSet, draft.seenSet) ? await saveSeenSetSettings(token, draft.seenSet) : saved.seenSet;
  const filterNewAddons =
    saved.filterNewAddons !== draft.filterNewAddons ? (await saveAddonWatchSettings(token, draft.filterNewAddons)).filterNewAddons : saved.filterNewAddons;
  return { seenSet, filterNewAddons };
}
