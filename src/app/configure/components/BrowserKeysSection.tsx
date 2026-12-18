"use client";

import { clearAuthKey } from "../../../lib/stremio-sync";
import { clearSession } from "../../../lib/nuvio-sync";
import { keysKeptInBrowser, type Player } from "../../../lib/player-sync";

const NAMES: Record<Player, string> = { stremio: "Stremio", nuvio: "Nuvio" };

/**
 * Keys linked in this browser before the Stremboxd Account. They keep working on save, and can
 * only be unlinked here: players are linked from the account above. Nothing shows when there is none.
 */
export function BrowserKeysSection({
  stremioLinked,
  onStremioLinkedChange,
  nuvioLinked,
  onNuvioLinkedChange,
}: {
  stremioLinked: boolean;
  onStremioLinkedChange: (linked: boolean) => void;
  nuvioLinked: boolean;
  onNuvioLinkedChange: (linked: boolean) => void;
}) {
  const kept = keysKeptInBrowser({ stremio: stremioLinked, nuvio: nuvioLinked });
  if (kept.length === 0) return null;

  const unlink = (player: Player) => {
    if (player === "stremio") {
      clearAuthKey();
      onStremioLinkedChange(false);
    } else {
      clearSession();
      onNuvioLinkedChange(false);
    }
  };

  return (
    <section aria-labelledby="browser-keys-title" className="border-t border-line pt-8">
      <h3 id="browser-keys-title" className="text-[18px] font-medium text-foreground">
        Linked in this browser
      </h3>
      <p className="mt-1 text-[14px] text-dim">
        Linked here before your account. They keep working; once your players are linked in your account above, you can
        unlink them.
      </p>

      <ul className="mt-4 space-y-2">
        {kept.map((player) => (
          <li key={player} className="flex items-center justify-between gap-4 rounded-control bg-raised px-4 py-3.5">
            <div className="min-w-0">
              <p translate="no" className="text-[16px] font-medium text-foreground">
                {NAMES[player]}
              </p>
              <p className="mt-0.5 text-[14px] text-dim">Linked in this browser</p>
            </div>
            <button type="button" onClick={() => unlink(player)} className="btn btn-ghost btn-sm shrink-0">
              Unlink
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
