"use client";

import { Toggle } from "../../configure/components/primitives";
import type { SeenSetSettings } from "../../../lib/unseen-addons";
import { stremboxdUrl } from "../../../lib/sites";
import { StremboxdPitch } from "./AccountPanel";

/**
 * The member's Seen Set settings: also hide started films, when a series is hidden, and whether
 * their Letterboxd Watch Flags count (a Supporter with Letterboxd linked). A switch only moves the
 * page's draft; the side panel's Apply saves it, and catalogs follow from the next one Stremio loads.
 * The Settings tab of Unseen's /configure, under Stremio.
 */
export function SeenSetSettingsPanel({
  settings,
  letterboxd,
  onChange,
}: {
  settings: SeenSetSettings;
  /** From the Unseen session: whether Letterboxd is linked to the account, and supporter access. */
  letterboxd: { linked: boolean; supporter: boolean };
  onChange: (next: SeenSetSettings) => void;
}) {
  const rows = [
    {
      label: "Also hide started films",
      hint: "A film played for 10 minutes or more counts as seen.",
      enabled: settings.hideStartedFilms,
      toggle: () => onChange({ ...settings, hideStartedFilms: !settings.hideStartedFilms }),
    },
    {
      label: "Hide a series once started",
      hint: "Off: a series hides once every aired episode is watched, and comes back when a new one airs.",
      enabled: settings.hideSeries === "started",
      toggle: () => onChange({ ...settings, hideSeries: settings.hideSeries === "started" ? "finished" : "started" }),
    },
  ];

  const addLetterboxd = settings.addLetterboxd ?? false;
  const letterboxdAvailable = letterboxd.linked && letterboxd.supporter;
  /** Why Letterboxd cannot count now; null when it can. */
  const letterboxdNeeds = !letterboxd.linked ? "Link Letterboxd on your account" : !letterboxd.supporter ? "Supporter only" : null;

  return (
    <section aria-labelledby="unseen-settings-title">
      <h3 id="unseen-settings-title" className="text-[18px] font-medium text-foreground">
        What counts as seen
      </h3>
      <p className="mt-1 text-[13px] text-dim">Changes here are saved when you Apply.</p>
      <ul className="mt-3 space-y-2">
        {rows.map((row) => (
          <li key={row.label} className="flex items-center justify-between gap-4 rounded-control bg-raised px-4 py-3">
            <div className="min-w-0">
              <p className="text-[15px]">{row.label}</p>
              <p className="mt-0.5 text-[13px] text-dim">{row.hint}</p>
            </div>
            <Toggle enabled={row.enabled} onToggle={row.toggle} label={row.label} />
          </li>
        ))}
        <li className="flex items-center justify-between gap-4 rounded-control bg-raised px-4 py-3">
          <div className="min-w-0">
            <p className="text-[15px]">Add Letterboxd</p>
            <p className="mt-0.5 text-[13px] text-dim">
              Films you marked watched on Letterboxd count as seen too.
              {letterboxdNeeds && (
                <>
                  {" "}
                  {addLetterboxd ? "Paused: " : ""}
                  <a href={stremboxdUrl("/account")} className="link-quiet">
                    {letterboxdNeeds}
                  </a>
                  .
                </>
              )}
              {!letterboxd.linked && <StremboxdPitch />}
            </p>
          </div>
          {/* Off it always turns; on, only while available. */}
          {(letterboxdAvailable || addLetterboxd) && (
            <Toggle
              enabled={addLetterboxd}
              onToggle={() => onChange({ ...settings, addLetterboxd: !addLetterboxd })}
              label="Add Letterboxd"
            />
          )}
        </li>
      </ul>
    </section>
  );
}
