"use client";

import type { ReactNode } from "react";
import type { UserPreferences } from "../../../types/preferences";
import { ActionsRow } from "./ActionsRow";
import { Toggle } from "./primitives";

type DisplayOptionsProps =
  | {
      mode: "public";
      showRatings: boolean;
      onShowRatingsChange: (v: boolean) => void;
      hideUnreleased: boolean;
      onHideUnreleasedChange: (v: boolean) => void;
      hideNoHomeRelease: boolean;
      onHideNoHomeReleaseChange: (v: boolean) => void;
      publicSearch: boolean;
      onPublicSearchChange: (v: boolean) => void;
      /** Extra rows rendered at the end of the list, styled like the others */
      children?: ReactNode;
    }
  | {
      mode: "full";
      preferences: UserPreferences;
      onPreferencesChange: (prefs: UserPreferences) => void;
      entitled: boolean;
      /** Called with an explanation when the member cannot turn a Supporter action on */
      onBlocked: (message: string) => void;
      /** Extra rows rendered at the end of the list, styled like the others */
      children?: ReactNode;
    };

export function DisplayOptionsSection(props: DisplayOptionsProps) {
  if (props.mode === "public") {
    return (
      <div>
        <h3 className="text-[18px] font-medium text-foreground">Display options</h3>
        <div className="mt-3 space-y-2">
          <div className="flex items-center justify-between gap-4 rounded-control bg-raised px-4 py-3.5">
            <div className="min-w-0">
              <p className="text-[16px] font-medium text-foreground">Show Letterboxd ratings</p>
              <p className="mt-0.5 text-[14px] text-dim">On posters and in stream info</p>
            </div>
            <Toggle
              enabled={props.showRatings}
              label="Show Letterboxd ratings"
              onToggle={() => props.onShowRatingsChange(!props.showRatings)}
            />
          </div>
          <div className="flex items-center justify-between gap-4 rounded-control bg-raised px-4 py-3.5">
            <div className="min-w-0">
              <p className="text-[16px] font-medium text-foreground">Hide unreleased films</p>
              <p className="mt-0.5 text-[14px] text-dim">Hide films that haven&apos;t been released yet</p>
            </div>
            <Toggle
              enabled={props.hideUnreleased}
              label="Hide unreleased films"
              onToggle={() => props.onHideUnreleasedChange(!props.hideUnreleased)}
            />
          </div>
          <div className="flex items-center justify-between gap-4 rounded-control bg-raised px-4 py-3.5">
            <div className="min-w-0">
              <p className="text-[16px] font-medium text-foreground">Hide films without a home release</p>
              <p className="mt-0.5 text-[14px] text-dim">Hide films not yet available digitally, physically or on TV</p>
            </div>
            <Toggle
              enabled={props.hideNoHomeRelease}
              label="Hide films without a home release"
              onToggle={() => props.onHideNoHomeReleaseChange(!props.hideNoHomeRelease)}
            />
          </div>
          <div className="flex items-center justify-between gap-4 rounded-control bg-raised px-4 py-3.5">
            <div className="min-w-0">
              <p className="text-[16px] font-medium text-foreground">Letterboxd search</p>
              <p className="mt-0.5 text-[14px] text-dim">Search films directly via Letterboxd in Stremio and Nuvio</p>
            </div>
            <Toggle
              enabled={props.publicSearch}
              label="Letterboxd search"
              onToggle={() => props.onPublicSearchChange(!props.publicSearch)}
            />
          </div>
          {props.children}
        </div>
      </div>
    );
  }

  const { preferences, onPreferencesChange, entitled, onBlocked, children } = props;
  const items = [
    { key: "showRatings" as const, label: "Show Letterboxd ratings", description: "On posters and in stream info", defaultOn: true },
    { key: "showReviews" as const, label: "Popular reviews", description: "Show popular Letterboxd reviews on film pages", defaultOn: true },
    { key: "hideUnreleased" as const, label: "Hide unreleased films", description: "Hide films that haven't been released yet", defaultOn: false },
    { key: "hideNoHomeRelease" as const, label: "Hide films without a home release", description: "Hide films not yet available digitally, physically or on TV", defaultOn: false },
    { key: "search" as const, label: "Letterboxd search", description: "Search films directly via Letterboxd in Stremio and Nuvio", defaultOn: true },
  ] as const;

  return (
    <div>
      <h3 className="text-[18px] font-medium text-foreground">Display options</h3>
      <div className="mt-3 space-y-2">
        {items.map(({ key, label, description, defaultOn }, index) => {
          const enabled = defaultOn ? preferences[key] !== false : preferences[key] === true;
          const row = (
            <div key={key} className="flex items-center justify-between gap-4 rounded-control bg-raised px-4 py-3.5">
              <div className="min-w-0">
                <p className="text-[16px] font-medium text-foreground">{label}</p>
                <p className="mt-0.5 text-[14px] text-dim">{description}</p>
              </div>
              <Toggle
                enabled={enabled}
                label={label}
                onToggle={() => onPreferencesChange({ ...preferences, [key]: !enabled })}
              />
            </div>
          );
          // The actions sit right after the ratings, where the single toggle used to be.
          if (index !== 0) return row;
          return [
            row,
            <ActionsRow
              key="actions"
              preferences={preferences}
              onPreferencesChange={onPreferencesChange}
              entitled={entitled}
              onBlocked={onBlocked}
            />,
          ];
        })}
        {children}
      </div>
    </div>
  );
}
