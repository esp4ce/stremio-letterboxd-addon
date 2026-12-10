import type { StreamAction, UserPreferences } from "../types/preferences";

/** Same order and defaults as the addon. */
export const STREAM_ACTIONS: ReadonlyArray<{ key: StreamAction; label: string; description: string }> = [
  { key: "rate", label: "Rate", description: "Rate the film on Letterboxd" },
  { key: "watched", label: "Watched", description: "Mark or unmark as watched" },
  { key: "diary", label: "Diary", description: "Log to your diary, dated today" },
  { key: "liked", label: "Like", description: "Like or unlike the film" },
  { key: "watchlist", label: "Watchlist", description: "Add to or remove from your watchlist" },
];

/**
 * Per-action choices as saved, defaults filled in. Ignores the master switch.
 * Diary only writes for Supporters: on by default for them, off for everyone else.
 */
export function resolveStreamActions(prefs: UserPreferences, entitled: boolean): Record<StreamAction, boolean> {
  const chosen = prefs.actions ?? {};
  return {
    rate: chosen.rate ?? true,
    watched: chosen.watched ?? true,
    diary: chosen.diary ?? entitled,
    liked: chosen.liked ?? true,
    watchlist: chosen.watchlist ?? true,
  };
}

export function withActionChoice(prefs: UserPreferences, action: StreamAction, enabled: boolean): UserPreferences {
  return { ...prefs, actions: { ...prefs.actions, [action]: enabled } };
}

export type ActionChoiceControl = { kind: "toggle"; enabled: boolean; next: boolean } | { kind: "blocked" };

/**
 * Diary only writes for Supporters: anyone else sees it locked and off. A former
 * Supporter who left it on still gets the button in Stremio, so they can turn it off.
 */
export function actionChoiceControl(
  prefs: UserPreferences,
  action: StreamAction,
  access: { entitled: boolean },
): ActionChoiceControl {
  const enabled = resolveStreamActions(prefs, access.entitled)[action];
  if (action === "diary" && !access.entitled && !enabled) return { kind: "blocked" };
  return { kind: "toggle", enabled, next: !enabled };
}

/** Same sentence as the page shown when a locked Diary button is clicked in Stremio. */
export const DIARY_BLOCKED_MESSAGE = "Log to Diary needs a supporter subscription.";
