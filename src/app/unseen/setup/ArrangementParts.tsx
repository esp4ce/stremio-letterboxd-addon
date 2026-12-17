"use client";

import type { ReactNode } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripIcon } from "../../configure/components/primitives";
import { TRASH_PATH } from "../../configure/components/constants";
import { catalogLabel } from "../../../lib/unseen-configure";

const EYE_PATH =
  "M15 12a3 3 0 11-6 0 3 3 0 016 0z M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z";
const EYE_OFF_PATH =
  "M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21";

/** One addon of an Arrangement list (Stremio's or Nuvio's), dragged by its grip as a whole, its catalogs with it. */
export function SortableAddon({ id, header, children }: { id: string; header: ReactNode; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={isDragging ? "relative z-10 opacity-50" : ""}>
      <div className="flex items-center gap-2 rounded-control bg-raised px-3 py-2.5">
        <button
          type="button"
          {...listeners}
          {...attributes}
          tabIndex={-1}
          className="-my-2 -ml-1 flex h-10 w-8 flex-shrink-0 cursor-grab items-center justify-center text-dim hover:text-muted active:cursor-grabbing touch-none"
          aria-label="Drag to reorder"
        >
          <GripIcon />
        </button>
        {header}
      </div>
      {children}
    </li>
  );
}

/** The trash button that takes an addon out of the list. */
export function RemoveAddonButton({ name, onRemove, disabled, title }: { name: string; onRemove: () => void; disabled: boolean; title?: string }) {
  return (
    <button
      type="button"
      onClick={onRemove}
      disabled={disabled}
      title={title}
      aria-label={`Remove ${name}`}
      className="-m-2 flex-shrink-0 p-2 text-dim transition-colors hover:text-foreground disabled:opacity-40 disabled:hover:text-dim"
    >
      <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={TRASH_PATH} />
      </svg>
    </button>
  );
}

/** The eye that hides a catalog's row from the home screen, or shows it again. */
export function HideFromHomeButton({
  catalog,
  onToggle,
  disabled,
  title,
}: {
  catalog: { name: string; type: string; hidden: boolean };
  onToggle: () => void;
  disabled: boolean;
  title: string;
}) {
  const label = catalogLabel(catalog);
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      title={title}
      aria-label={catalog.hidden ? `Show ${label} on home` : `Hide ${label} from home`}
      aria-pressed={catalog.hidden}
      className="-m-1 flex-shrink-0 rounded-control p-2 text-dim transition-colors hover:text-foreground disabled:opacity-40 disabled:hover:text-dim"
    >
      <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={catalog.hidden ? EYE_OFF_PATH : EYE_PATH} />
      </svg>
    </button>
  );
}

/** What a tab shows while a platform's addons are read, or when they could not be. */
export function AddonsStatus({ phase, platform }: { phase: "loading" | "failed"; platform: "Stremio" | "Nuvio" }) {
  return phase === "loading" ? (
    <p className="py-10 text-center text-[16px] text-muted" role="status">
      Reading your {platform} addons…
    </p>
  ) : (
    <p className="py-10 text-center text-[16px] text-red-400" role="alert">
      Your {platform} addons could not be read. Reload the page to try again.
    </p>
  );
}
