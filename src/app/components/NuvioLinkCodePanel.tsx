"use client";

import { WaitingRow } from "./StremioLinkCodePanel";

/** The Nuvio pairing code a member types at nuvio.tv/link, while waiting for them. */
export function NuvioLinkCodePanel({ code, onCancel }: { code: { code: string; link: string }; onCancel: () => void }) {
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <p className="text-[14px] text-muted">
        Open{" "}
        <a href={code.link} target="_blank" rel="noopener noreferrer" className="text-foreground underline underline-offset-2">
          nuvio.tv/link
        </a>{" "}
        and enter this code:
      </p>
      <p translate="no" className="ph-no-capture mt-2 rounded-control bg-background/70 px-3 py-2 text-center font-mono text-[24px] tracking-[0.3em] text-foreground">
        {code.code}
      </p>
      <WaitingRow onCancel={onCancel} />
    </div>
  );
}
