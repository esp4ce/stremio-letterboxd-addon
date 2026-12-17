"use client";

import { useEffect, useState } from "react";
import type { ToastItem } from "../../components/Toasts";
import { UnseenRequestError, type UnseenToken } from "../../../lib/unseen-addons";
import {
  applyNuvioArrangement,
  listNuvioAddons,
  nuvioApplyRequestOf,
  nuvioArrangementChanged,
  nuvioArrangementOf,
  nuvioFilterChoice,
  type NuvioArrangementState,
  type NuvioCatalog,
} from "../../../lib/unseen-nuvio";
import { allowanceOf, pausedCatalogs, type Allowance } from "../../../lib/unseen-allowance";

/** `relink`: Nuvio refused Unseen's session, the member links Nuvio again. */
export type NuvioPhase = "loading" | "failed" | "relink" | "ready" | "applying";

const NOTICE_MS = 6000;

const expired = (error: unknown) => error instanceof UnseenRequestError && error.code === "NUVIO_SESSION_EXPIRED";

/**
 * The member's Nuvio addons as Unseen's /configure edits them (esp4ce/unseen-core#19): read through
 * the relay, drafted (order, removals, addon names, home rows renamed or hidden, Hide seen within
 * the free allowance), and written by one Apply after a backup of the list and the home rows. Held
 * by the page, as the Stremio one. Nothing is read while `enabled` is false (Nuvio not linked).
 */
export function useNuvioArrangement(
  token: UnseenToken,
  enabled: boolean,
  notify: (message: string, tone: ToastItem["tone"], durationMs: number) => void,
) {
  const [phase, setPhase] = useState<NuvioPhase>("loading");
  const [state, setState] = useState<NuvioArrangementState>(nuvioArrangementOf([]));
  /** The addons as read, before any choice: what Apply compares the draft with. */
  const [read, setRead] = useState<NuvioArrangementState>(nuvioArrangementOf([]));
  const [allowance, setAllowance] = useState<Allowance>({ free: 3, counted: true });
  const [reloads, setReloads] = useState(0);
  const [writes, setWrites] = useState(0);
  /** The member tried to go past the free allowance: the counter stands out and the offer opens. */
  const [overAllowance, setOverAllowance] = useState(false);
  const [offerClosed, setOfferClosed] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    listNuvioAddons(token)
      .then((view) => {
        if (cancelled) return;
        // Unlike Stremio, nothing is ticked on a first visit: Hide seen on Nuvio is the member's own choice.
        setRead(nuvioArrangementOf(view.addons));
        setState(nuvioArrangementOf(view.addons));
        setAllowance(allowanceOf(view));
        setPhase("ready");
      })
      .catch((error: unknown) => !cancelled && setPhase(expired(error) ? "relink" : "failed"));
    return () => {
      cancelled = true;
    };
  }, [token, enabled, reloads]);

  const busy = phase !== "ready";

  const openOffer = () => {
    setOverAllowance(true);
    setOfferClosed(false);
  };

  /** Turns Hide seen on or off; past the allowance the switch stays off and the offer opens. */
  const toggleFilter = (key: string, catalog: NuvioCatalog) => {
    if (busy) return;
    const { state: next, blocked } = nuvioFilterChoice(state, allowance, key, catalog.type, catalog.id);
    if (blocked) return openOffer();
    setState(next);
  };

  const apply = async () => {
    if (busy) return;
    setPhase("applying");
    try {
      await applyNuvioArrangement(token, nuvioApplyRequestOf(state));
      notify("Done. Restart Nuvio to see your new home.", "success", NOTICE_MS);
      setOverAllowance(false);
      setWrites((n) => n + 1);
      setReloads((n) => n + 1);
    } catch (error) {
      if (expired(error)) {
        setPhase("relink");
        return;
      }
      const code = error instanceof UnseenRequestError ? error.code : null;
      if (code === "FREE_ALLOWANCE_EXCEEDED") {
        openOffer();
        notify("Your free catalogs are all in use. Turn one off, or support to hide seen titles everywhere.", "upsell", NOTICE_MS);
      } else if (code === "SUPPORTER_ACCESS_UNKNOWN") {
        notify("Your supporter access couldn't be checked. Nothing was changed; try again in a moment.", "error", NOTICE_MS);
      } else {
        notify("Your Nuvio addons could not be updated. Nothing was changed; try again.", "error", NOTICE_MS);
      }
    }
    setPhase("ready");
  };

  return {
    phase,
    busy,
    state,
    /** True when Apply has something to write in Nuvio. */
    changed: nuvioArrangementChanged(read, state),
    edit: (next: NuvioArrangementState) => !busy && setState(next),
    allowance,
    overAllowance,
    offerShown: !offerClosed && allowance.counted && (overAllowance || pausedCatalogs(state).length > 0),
    closeOffer: () => setOfferClosed(true),
    toggleFilter,
    apply,
    writes,
    reload: () => setReloads((n) => n + 1),
    /** A purchase made on the page: the counter stops standing out, and the allowance is read again. */
    purchased: () => {
      setOverAllowance(false);
      setReloads((n) => n + 1);
    },
  };
}

export type NuvioArrangement = ReturnType<typeof useNuvioArrangement>;
