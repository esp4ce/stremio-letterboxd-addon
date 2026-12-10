"use client";

import { useState } from "react";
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
 * The details fold away behind a chevron, closed by default, like the catalog cards;
 * off hides them entirely: nothing below it reaches Stremio anyway.
 */
export function ActionsRow({ preferences, onPreferencesChange, entitled, onBlocked }: ActionsRowProps) {
  const masterOn = preferences.showActions !== false;
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="rounded-control bg-raised px-4 py-3.5">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[16px] font-medium text-foreground">Letterboxd actions</p>
          <p className="mt-0.5 text-[14px] text-dim">Buttons on each film in Stremio</p>
        </div>
        {masterOn && expanded && (
          <button
            type="button"
            onClick={() => setExpanded((open) => !open)}
            className={`-m-1 ml-auto flex-shrink-0 rounded-control p-2 text-dim transition-colors hover:text-foreground ${expanded ? "bg-line-strong text-foreground" : ""}`}
            title="Choose actions"
            aria-label="Choose actions"
            aria-expanded={expanded}
          >
            <svg className={`h-3.5 w-3.5 transition-transform ${expanded ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        )}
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
