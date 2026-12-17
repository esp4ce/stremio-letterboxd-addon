"use client";

import { useEffect, useRef, useState } from "react";
import { StremioLinkCodePanel } from "./StremioLinkCodePanel";
import { NuvioLinkCodePanel } from "./NuvioLinkCodePanel";
import {
  requestNuvioLinkCode,
  requestStremioLinkCode,
  waitForNuvioLink,
  waitForStremioLink,
  type UnseenLinkCode,
  type UnseenNuvioCode,
} from "../../lib/unseen-link";
import { accountErrorMessage, UnseenAccountError } from "../../lib/unseen-session";

export type LinkPlatform = "Stremio" | "Nuvio";
export type PendingLinkCode = { platform: "Stremio"; code: UnseenLinkCode } | { platform: "Nuvio"; code: UnseenNuvioCode };

/**
 * Linking Stremio (link.stremio.com code) or Nuvio (pairing code) to the Stremboxd Account, as
 * /unseen/setup and /account do it: `link` shows the code, waits for the member, and resolves to
 * the session token once linked; null when cancelled or failed (`onFailed` says why).
 */
export function usePlatformLink({ onFailed }: { onFailed: (message: string) => void }) {
  const [linking, setLinking] = useState<LinkPlatform | null>(null);
  const [pending, setPending] = useState<PendingLinkCode | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const link = async (platform: LinkPlatform): Promise<string | null> => {
    setLinking(platform);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      if (platform === "Stremio") {
        const code = await requestStremioLinkCode();
        setPending({ platform, code });
        return await waitForStremioLink(code.ticket, controller.signal);
      }
      const code = await requestNuvioLinkCode();
      setPending({ platform, code });
      return await waitForNuvioLink(code.ticket, controller.signal, { intervalMs: code.pollIntervalMs });
    } catch (error) {
      // A cancel is a deliberate abort, not a failure worth an error message.
      if (!controller.signal.aborted) {
        const reason = error instanceof UnseenAccountError ? accountErrorMessage(error.code) : null;
        onFailed(reason ?? "Linking failed or timed out. Request a new code and try again.");
      }
      return null;
    } finally {
      setLinking(null);
      setPending(null);
      abortRef.current = null;
    }
  };

  const cancel = () => abortRef.current?.abort();

  return { linking, pending, link, cancel };
}

/** The code the member scans or types while a link waits for them. */
export function PendingLinkCodePanel({ pending, onCancel }: { pending: PendingLinkCode; onCancel: () => void }) {
  return pending.platform === "Stremio" ? (
    <StremioLinkCodePanel code={pending.code} onCancel={onCancel} />
  ) : (
    <NuvioLinkCodePanel code={pending.code} onCancel={onCancel} />
  );
}
