"use client";

import { useEffect, useState } from "react";
import { applyHideSeen, listUnseenAddons, type UnseenAddon } from "../../../lib/unseen-addons";
import { BackupsPanel } from "./BackupsPanel";

type State =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "ready"; addons: UnseenAddon[] }
  | { kind: "applying"; addons: UnseenAddon[] }
  | { kind: "done"; addons: UnseenAddon[] };

const keyOf = (manifestId: string, type: string, id: string) => JSON.stringify([manifestId, type, id]);

/**
 * Unseen setup, step 2: the member's addons in their real Stremio order, a "Hide seen" switch
 * per catalog, then Apply. The relay saves a copy of their addon list before writing it; the
 * Backups section below takes changes back.
 */
export function HideSeenStep({ token }: { token: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  /** Bumped when the addons were rewritten from the Backups section, to read them again. */
  const [reloads, setReloads] = useState(0);
  /** Bumped after each Apply, so the Backups section shows the new copy. */
  const [writes, setWrites] = useState(0);

  useEffect(() => {
    let cancelled = false;
    listUnseenAddons(token)
      .then((addons) => {
        if (cancelled) return;
        setTicked(
          new Set(addons.flatMap((a) => a.catalogs.filter((c) => c.filtered).map((c) => keyOf(a.manifestId, c.type, c.id)))),
        );
        setState({ kind: "ready", addons });
      })
      .catch(() => !cancelled && setState({ kind: "failed" }));
    return () => {
      cancelled = true;
    };
  }, [token, reloads]);

  if (state.kind === "loading") {
    return <p className="py-10 text-center text-[16px] text-muted" role="status">Reading your Stremio addons…</p>;
  }
  if (state.kind === "failed") {
    return (
      <p className="py-10 text-center text-[16px] text-red-400" role="alert">
        Your Stremio addons could not be read. Reload the page to try again.
      </p>
    );
  }

  const { addons } = state;
  const toggle = (key: string) =>
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const apply = async () => {
    setError(null);
    setState({ kind: "applying", addons });
    try {
      await applyHideSeen(
        token,
        addons
          .filter((a) => a.wrappable)
          .map((a) => ({
            manifestId: a.manifestId,
            catalogs: a.catalogs
              .filter((c) => ticked.has(keyOf(a.manifestId, c.type, c.id)))
              .map((c): [string, string] => [c.type, c.id]),
          })),
      );
      setState({ kind: "done", addons });
      setWrites((n) => n + 1);
    } catch {
      setState({ kind: "ready", addons });
      setError("Your addons could not be updated. Nothing was changed; try again.");
    }
  };

  return (
    <div className="mx-auto w-full max-w-[720px] py-10">
      <h1 className="text-[28px] font-medium leading-[1.08] tracking-[-0.035em] sm:text-[40px]">Choose catalogs</h1>
      <p className="mt-3 text-[16px] text-muted">Your addons, in your Stremio order. Tick the catalogs that should hide what you have seen.</p>

      <ol className="mt-8 flex flex-col gap-6">
        {addons.map((addon, index) => (
          <li key={`${addon.manifestId}-${index}`} className="border-l border-line-strong pl-5">
            <p className="text-[18px] font-medium">{addon.name}</p>
            {!addon.wrappable && <p className="mt-0.5 text-[14px] text-dim">Can&apos;t be filtered yet.</p>}
            <ul className="mt-2 flex flex-col gap-1">
              {addon.catalogs.map((catalog) => {
                const key = keyOf(addon.manifestId, catalog.type, catalog.id);
                return (
                  <li key={key}>
                    <label className={`flex items-center gap-3 py-1 text-[16px] ${catalog.filterable ? "" : "text-dim"}`}>
                      <input
                        type="checkbox"
                        checked={ticked.has(key)}
                        disabled={!catalog.filterable || state.kind !== "ready"}
                        onChange={() => toggle(key)}
                      />
                      <span>
                        {catalog.name} <span className="text-dim">· {catalog.type}</span>
                      </span>
                      {catalog.filterable && <span className="ml-auto text-[13px] text-dim">Hide seen</span>}
                    </label>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ol>

      <div className="mt-8">
        {state.kind === "done" ? (
          <p className="text-[18px] font-medium" role="status">
            Done — restart Stremio or refresh its home
          </p>
        ) : (
          <button type="button" onClick={apply} disabled={state.kind !== "ready"} className="btn btn-primary w-full sm:w-auto">
            {state.kind === "applying" ? "Applying…" : "Apply"}
          </button>
        )}
        {error && (
          <p className="mt-3 text-[14px] text-red-400" role="alert">
            {error}
          </p>
        )}
      </div>

      <BackupsPanel token={token} refreshKey={writes} onChanged={() => setReloads((n) => n + 1)} />
    </div>
  );
}
