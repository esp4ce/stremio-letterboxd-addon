"use client";

import type { LinkCode } from "../../lib/stremio-sync";

/**
 * The Stremio link code a member scans or types to link their account, while waiting for them.
 * `framed={false}` drops the panel's own border when it already sits inside a card.
 */
export function StremioLinkCodePanel({
  code,
  onCancel,
  framed = true,
}: {
  code: LinkCode;
  onCancel: () => void;
  framed?: boolean;
}) {
  return (
    <div className={framed ? "rounded-card border border-line bg-surface p-4" : undefined}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        {/* Stremio serves the QR image itself, so no client-side QR library is needed. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={code.qrcode}
          alt="QR code linking to Stremio"
          width={96}
          height={96}
          className="h-24 w-24 flex-shrink-0 self-start rounded-control bg-foreground p-1.5 sm:self-auto"
        />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] text-muted">
            Scan the code, or open{" "}
            <a
              href={code.link}
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline underline-offset-2"
            >
              link.stremio.com
            </a>{" "}
            and enter this code:
          </p>
          <p translate="no" className="ph-no-capture mt-2 rounded-control bg-background/70 px-3 py-2 text-center font-mono text-[24px] tracking-[0.3em] text-foreground sm:text-left">
            {code.code}
          </p>
        </div>
      </div>
      <WaitingRow onCancel={onCancel} />
    </div>
  );
}

export function WaitingRow({ onCancel }: { onCancel: () => void }) {
  return (
    <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-3">
      <span className="text-[14px] text-dim" role="status">
        Waiting for confirmation…
      </span>
      <button type="button" onClick={onCancel} className="btn btn-ghost btn-sm shrink-0">
        Cancel
      </button>
    </div>
  );
}
