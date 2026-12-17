/** Where the member is: their browser's locale and time zone unless given. */
export interface MemberClock {
  locale?: string;
  timeZone?: string;
}

/** The day a moment falls on where the member is, as a comparable key. */
const dayOf = (date: Date, timeZone: string | undefined) =>
  new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).format(date);

const yearOf = (date: Date, timeZone: string | undefined) => new Intl.DateTimeFormat("en-CA", { year: "numeric", timeZone }).format(date);

/**
 * The Backups tab's Undo button: it names the member's change it takes back by when it was made
 * (the time alone today, the date too otherwise, the year too in another year), and is off when no
 * change of theirs is left to undo. Pure.
 */
export function undoButtonOf(target: { takenAt: string } | null, now: Date, { locale, timeZone }: MemberClock = {}): { label: string; disabled: boolean } {
  if (!target) return { label: "Undo last change", disabled: true };
  const at = new Date(target.takenAt);
  // The time as the locale writes it (14:02, 2:02 PM, 00:30), the date before it on another day.
  const time = new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone }).format(at);
  if (dayOf(at, timeZone) === dayOf(now, timeZone)) return { label: `Undo the change of ${time}`, disabled: false };
  const year = yearOf(at, timeZone) === yearOf(now, timeZone) ? {} : ({ year: "numeric" } as const);
  const date = new Intl.DateTimeFormat(locale, { ...year, month: "short", day: "numeric", timeZone }).format(at);
  return { label: `Undo the change of ${date}, ${time}`, disabled: false };
}
