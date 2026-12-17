"use client";

import { useEffect, useRef, useState } from "react";
import type { ToastItem } from "../../components/Toasts";
import { applyChoices, listUnseenAddons, UnseenRequestError, type UnseenAddons, type UnseenCatalog, type UnseenToken } from "../../../lib/unseen-addons";
import { applyRequestOf, arrangementChanged, arrangementOf, type ArrangementState } from "../../../lib/unseen-arrangement";
import { allowanceOf, draftOfRead, filterChoice, pausedCatalogs, type Allowance } from "../../../lib/unseen-allowance";

export type ArrangementPhase = "loading" | "failed" | "ready" | "applying";

/** How long a message stays on screen. */
const NOTICE_MS = 6000;

/**
 * The member's Stremio addons as Unseen's /configure edits them: read through the relay, drafted
 * (order, removals, names, hidden rows, Hide seen within the free allowance), and written by one
 * Apply after a backup. Held by the page, so the Addons tab edits the draft and the side panel
 * sums it up and applies it. Nothing is read while `enabled` is false (Stremio not linked).
 */
export function useStremioArrangement(
  token: UnseenToken,
  enabled: boolean,
  notify: (message: string, tone: ToastItem["tone"], durationMs: number) => void,
) {
  const [phase, setPhase] = useState<ArrangementPhase>("loading");
  const [state, setState] = useState<ArrangementState>(arrangementOf([]));
  /** The addons as read, before any choice: what Apply compares the draft with. */
  const [read, setRead] = useState<ArrangementState>(arrangementOf([]));
  const [allowance, setAllowance] = useState<Allowance>({ free: 3, counted: true });
  /** Bumped when the addons were rewritten (Apply, Backups, addon watch), to read them again. */
  const [reloads, setReloads] = useState(0);
  /** Bumped after each write, so the Backups and addon watch sections read theirs again. */
  const [writes, setWrites] = useState(0);
  /** The member tried to go past the free allowance: the counter stands out and the offer opens. */
  const [overAllowance, setOverAllowance] = useState(false);
  const [offerClosed, setOfferClosed] = useState(false);
  /** Whether the addons were read yet: only the first read gets the first choices. */
  const readOnce = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    listUnseenAddons(token)
      .then((view: UnseenAddons) => {
        if (cancelled) return;
        // A first visit starts with Cinemeta's popular catalogs ticked; nothing is written before Apply.
        // Read again after an Apply, Undo or Restore, the addons show as they are.
        setRead(arrangementOf(view.addons));
        setState(draftOfRead(arrangementOf(view.addons), { firstRead: !readOnce.current }));
        readOnce.current = true;
        setAllowance(allowanceOf(view));
        setPhase("ready");
      })
      .catch(() => !cancelled && setPhase("failed"));
    return () => {
      cancelled = true;
    };
  }, [token, enabled, reloads]);

  const busy = phase !== "ready";

  /** Turns Hide seen on or off; past the allowance the switch stays off and the offer opens. */
  const toggleFilter = (key: string, catalog: UnseenCatalog) => {
    if (busy) return;
    const { state: next, blocked } = filterChoice(state, allowance, key, catalog.type, catalog.id);
    if (blocked) {
      setOverAllowance(true);
      setOfferClosed(false);
      return;
    }
    setState(next);
  };

  const apply = async () => {
    if (busy) return;
    setPhase("applying");
    try {
      await applyChoices(token, applyRequestOf(state));
      notify("Done. Restart Stremio or refresh its home.", "success", NOTICE_MS);
      setOverAllowance(false);
      setWrites((n) => n + 1);
      setReloads((n) => n + 1);
    } catch (error) {
      const code = error instanceof UnseenRequestError ? error.code : null;
      if (code === "FREE_ALLOWANCE_EXCEEDED") {
        setOverAllowance(true);
        setOfferClosed(false);
        notify("Your free catalogs are all in use. Turn one off, or support to hide seen titles everywhere.", "upsell", NOTICE_MS);
      } else if (code === "SUPPORTER_ACCESS_UNKNOWN") {
        notify("Your supporter access couldn't be checked. Nothing was changed; try again in a moment.", "error", NOTICE_MS);
      } else {
        notify("Your addons could not be updated. Nothing was changed; try again.", "error", NOTICE_MS);
      }
    } finally {
      setPhase("ready");
    }
  };

  return {
    phase,
    busy,
    state,
    /** True when Apply has something to write in Stremio. */
    changed: arrangementChanged(read, state),
    /** Every other edit of the draft (order, removal, name, hidden row), ignored while busy. */
    edit: (next: ArrangementState) => !busy && setState(next),
    allowance,
    overAllowance,
    offerShown: !offerClosed && allowance.counted && (overAllowance || pausedCatalogs(state).length > 0),
    closeOffer: () => setOfferClosed(true),
    toggleFilter,
    apply,
    writes,
    reloads,
    /** Read the addons again (after a Backups Undo or Restore). */
    reload: () => setReloads((n) => n + 1),
    /** Unseen wrote elsewhere on the page (addon watch): read the addons and the backups again. */
    written: () => {
      setWrites((n) => n + 1);
      setReloads((n) => n + 1);
    },
    /** A purchase made on the page: the counter stops standing out. */
    purchased: () => setOverAllowance(false),
  };
}

export type StremioArrangement = ReturnType<typeof useStremioArrangement>;
