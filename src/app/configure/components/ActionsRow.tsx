"use client";

import type { UserPreferences } from "../../../types/preferences";
import { actionChoiceControl, DIARY_BLOCKED_MESSAGE, STREAM_ACTIONS, withActionChoice } from "../../../lib/stream-actions";
import { InfoHint } from "./InfoHint";
import { Toggle } from "./primitives";

interface ActionsRowProps {
  preferences: UserPreferences;
  onPreferencesChange: (prefs: UserPreferences) => void;
  entitled: boolean;
  /** Called with an explanation when the member cannot turn an action on */
  onBlocked: (message: string) => void;
}

const DIARY_DETAILS =
  "Adds the film to your Letterboxd diary, dated today, with an optional rating and like. Supporters only.";

/**
 * "Letterboxd actions" is the master switch; under it, one switch per Action Stream.
 * Off hides the details: nothing below it reaches Stremio anyway.
 */
export function ActionsRow({ preferences, onPreferencesChange, entitled, onBlocked }: ActionsRowProps) {
  const masterOn = preferences.showActions !== false;

  return (
    <div className="rounded-control bg-raised px-4 py-3.5">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[16px] font-medium text-foreground">Letterboxd actions</p>
          <p className="mt-0.5 text-[14px] text-dim">Buttons on each film in Stremio</p>
        </div>
        <Toggle
          enabled={masterOn}
          label="Letterboxd actions"
          onToggle={() => onPreferencesChange({ ...preferences, showActions: !masterOn })}
        />
      </div>

      {masterOn && (
        <ul className="mt-3 border-t border-line-strong pt-1">
          {STREAM_ACTIONS.map(({ key, label, description }) => {
            const control = actionChoiceControl(preferences, key, { entitled });
            const onToggle = () => {
              if (control.kind === "blocked") {
                onBlocked(DIARY_BLOCKED_MESSAGE);
                return;
              }
              onPreferencesChange(withActionChoice(preferences, key, control.next));
            };
            return (
              <li key={key} className="flex items-center justify-between gap-4 py-2.5">
                <div className="min-w-0">
                  {key === "diary" ? (
                    <InfoHint title={label} label="About the Diary button" details={DIARY_DETAILS} />
                  ) : (
                    <p className="text-[16px] font-medium text-foreground">{label}</p>
                  )}
                  <p className="mt-0.5 text-[14px] text-dim">{description}</p>
                </div>
                <Toggle enabled={control.kind === "toggle" && control.enabled} onToggle={onToggle} label={label} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
