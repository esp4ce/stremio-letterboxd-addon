"use client";

import type { UserPreferences } from "../../../types/preferences";
import {
  browserTimeZone,
  nativeSyncBlockedMessage,
  nativeSyncControl,
  profilesNote,
  profileSwitches,
  withNativeSync,
  withProfileNativeSync,
} from "../../../lib/native-sync";
import type { StremioProfiles } from "../../../lib/stremio-profiles";
import { InfoHint } from "./InfoHint";
import { Toggle } from "./primitives";

interface NativeSyncRowProps {
  /** null in public mode, where there is no account to write with */
  preferences: UserPreferences | null;
  onPreferencesChange?: (prefs: UserPreferences) => void;
  signedIn: boolean;
  entitled: boolean;
  /** Called with an explanation when the member cannot turn it on */
  onBlocked: (message: string) => void;
  /** The member's Stremio profiles as the server reaches them; null when unknown or not asked */
  stremioProfiles?: StremioProfiles | null;
}

const DETAILS =
  "Watch 80% of a film in Stremio and it's added to your public Letterboxd diary. Web and Desktop only for now.";

export function NativeSyncRow({ preferences, onPreferencesChange, signedIn, entitled, onBlocked, stremioProfiles = null }: NativeSyncRowProps) {
  const control = nativeSyncControl(preferences, { signedIn, entitled });
  const on = control.kind === "toggle" && control.enabled;
  // One switch per Stremio profile, for an account that has several and is on.
  const switches = on && preferences && stremioProfiles ? profileSwitches(preferences, stremioProfiles.profiles) : [];
  const note = on ? profilesNote({ signedIn, entitled, linked: stremioProfiles ? stremioProfiles.linked : null }) : null;

  const onToggle = () => {
    if (control.kind === "blocked") {
      onBlocked(nativeSyncBlockedMessage(control.reason));
      return;
    }
    if (preferences && onPreferencesChange) {
      onPreferencesChange(withNativeSync(preferences, control.next, browserTimeZone()));
    }
  };

  return (
    <div className="rounded-control bg-raised px-4 py-3.5">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <InfoHint title="Auto-log to Diary" label="About Auto-log to Diary" details={DETAILS} />
          <p className="mt-0.5 text-[14px] text-dim">Films watched in Stremio land in your public diary</p>
        </div>
        <Toggle enabled={on} onToggle={onToggle} label="Auto-log to Diary" />
      </div>
      {switches.length > 0 && (
        <ul className="mt-3 space-y-2.5 border-t border-line-strong pt-3">
          {switches.map((profile) => (
            <li key={profile.key} className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="truncate text-[14px]">{profile.name}</p>
                {profile.stuck && (
                  <p className="mt-0.5 text-[13px] text-dim">Could not be turned off on this Stremio profile yet. We will try again.</p>
                )}
              </div>
              <Toggle
                enabled={profile.enabled}
                onToggle={() => {
                  if (preferences && onPreferencesChange) onPreferencesChange(withProfileNativeSync(preferences, profile, !profile.enabled));
                }}
                label={`Auto-log to Diary on ${profile.name}`}
              />
            </li>
          ))}
        </ul>
      )}
      {note && <p className="mt-3 border-t border-line-strong pt-3 text-[13px] text-dim">{note}</p>}
    </div>
  );
}
