"use client";

import { useEffect, useState } from "react";
import type { ToastItem } from "../../components/Toasts";
import { UnseenRequestError, type UnseenToken } from "../../../lib/unseen-addons";
import { applyNuvioArrangement, listNuvioAddons, nuvioApplyRequestOf, nuvioArrangementChanged, nuvioArrangementOf, type NuvioArrangementState } from "../../../lib/unseen-nuvio";

/** `relink`: Nuvio refused Unseen's session, the member links Nuvio again. */
export type NuvioPhase = "loading" | "failed" | "relink" | "ready" | "applying";

const NOTICE_MS = 6000;

const expired = (error: unknown) => error instanceof UnseenRequestError && error.code === "NUVIO_SESSION_EXPIRED";

/**
 * The member's Nuvio addons as Unseen's /configure edits them (esp4ce/unseen-core#19): read through
 * the relay, drafted (order, removals, addon names, home rows renamed or hidden), and written by one
 * Apply after a backup of the list and the home rows. Held by the page, as the Stremio one.
 * Nothing is read while `enabled` is false (Nuvio not linked).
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
  const [reloads, setReloads] = useState(0);
  const [writes, setWrites] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    listNuvioAddons(token)
      .then((addons) => {
        if (cancelled) return;
        setRead(nuvioArrangementOf(addons));
        setState(nuvioArrangementOf(addons));
        setPhase("ready");
      })
      .catch((error: unknown) => !cancelled && setPhase(expired(error) ? "relink" : "failed"));
    return () => {
      cancelled = true;
    };
  }, [token, enabled, reloads]);

  const busy = phase !== "ready";

  const apply = async () => {
    if (busy) return;
    setPhase("applying");
    try {
      await applyNuvioArrangement(token, nuvioApplyRequestOf(state));
      notify("Done. Restart Nuvio to see your new home.", "success", NOTICE_MS);
      setWrites((n) => n + 1);
      setReloads((n) => n + 1);
    } catch (error) {
      if (expired(error)) {
        setPhase("relink");
        return;
      }
      notify("Your Nuvio addons could not be updated. Nothing was changed; try again.", "error", NOTICE_MS);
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
    apply,
    writes,
    reload: () => setReloads((n) => n + 1),
  };
}

export type NuvioArrangement = ReturnType<typeof useNuvioArrangement>;
