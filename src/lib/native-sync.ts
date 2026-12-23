import type { UserPreferences } from "../types/preferences";
import type { StremioProfileView } from "./stremio-profiles";

export function withNativeSync(prefs: UserPreferences, enabled: boolean, timeZone: string | undefined): UserPreferences {
  if (!enabled) return { ...prefs, nativeSync: false };
  return withBrowserTimeZone({ ...prefs, nativeSync: true }, timeZone);
}

export type NativeSyncBlockReason = "supporter" | "signin";

export type NativeSyncControl =
  | { kind: "toggle"; enabled: boolean; next: boolean }
  | { kind: "blocked"; reason: NativeSyncBlockReason };

/**
 * Everyone sees the toggle, but only a signed-in Supporter sees its real state and can
 * switch it. Anyone else sees it off: without supporter access nothing is ever logged,
 * whatever an old stored preference says.
 */
export function nativeSyncControl(
  prefs: UserPreferences | null,
  access: { signedIn: boolean; entitled: boolean },
): NativeSyncControl {
  if (!access.signedIn || !prefs) return { kind: "blocked", reason: "signin" };
  if (!access.entitled) return { kind: "blocked", reason: "supporter" };
  const stored = prefs.nativeSync === true;
  return { kind: "toggle", enabled: stored, next: !stored };
}

export function nativeSyncBlockedMessage(reason: NativeSyncBlockReason): string {
  return reason === "signin"
    ? "Auto-log to Diary needs you to sign in with your Letterboxd password and a supporter subscription."
    : "Auto-log to Diary needs a supporter subscription.";
}

/** One profile's switch under Auto-log to Diary. */
export interface ProfileSwitch {
  key: string;
  name: string;
  main: boolean;
  enabled: boolean;
  /** Still on in Stremio though the member saved it off, and still off here: it could not be turned off there yet. */
  stuck: boolean;
}

/**
 * The switches of an account with several Stremio profiles, the main one first: on for the main
 * profile, off for any other, unless the member said otherwise. Only the profiles that hold
 * Stremboxd, and none when a single one does.
 */
export function profileSwitches(prefs: UserPreferences, profiles: StremioProfileView[]): ProfileSwitch[] {
  const choices = prefs.nativeSyncProfiles;
  const switches = profiles
    .filter((profile) => profile.installed)
    .map((profile) => {
      const enabled = profile.main ? choices?.main !== false : choices?.others?.[profile.key] === true;
      return { key: profile.key, name: profile.name, main: profile.main, enabled, stuck: !enabled && profile.stuck === true };
    });
  return switches.length > 1 ? switches : [];
}

export function withProfileNativeSync(prefs: UserPreferences, profile: { key: string; main: boolean }, enabled: boolean): UserPreferences {
  const choices = prefs.nativeSyncProfiles ?? {};
  const next = profile.main ? { ...choices, main: enabled } : { ...choices, others: { ...choices.others, [profile.key]: enabled } };
  return { ...prefs, nativeSyncProfiles: next };
}

/** For a Supporter whose Stremio cannot be reached profile by profile: how to get the switches. */
export function profilesNote(access: { signedIn: boolean; entitled: boolean; linked: boolean | null }): string | null {
  if (!access.signedIn || !access.entitled || access.linked !== false) return null;
  return "Several Stremio profiles? Link Stremio in Accounts to choose which ones log to your diary.";
}

export function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/** Privacy-hardened browsers report UTC whatever the real zone: never let that replace a known one. */
const MASKED_ZONES = new Set(['UTC', 'Etc/UTC']);

/** The date of a Diary Entry follows the member's timezone: keep the stored one current. */
export function withBrowserTimeZone(prefs: UserPreferences, timeZone: string | undefined): UserPreferences {
  if (!timeZone || prefs.timezone === timeZone) return prefs;
  if (prefs.timezone && MASKED_ZONES.has(timeZone)) return prefs;
  return { ...prefs, timezone: timeZone };
}
