import type { AuthenticatedClient, LogEntry } from '../../letterboxd/letterboxd.client.js';

/**
 * The member's latest Diary Entry for this film on this local date, if any.
 * Only the latest entries are checked: a same-day duplicate is always recent.
 */
export async function findDiaryEntryOn(client: AuthenticatedClient, filmId: string, diaryDate: string): Promise<LogEntry | undefined> {
  const recent = await client.getMemberLogEntries({ perPage: 20 });
  return recent.items.find((e) => e.film.id === filmId && e.diaryDetails?.diaryDate === diaryDate);
}

/** Whether the member already has a Diary Entry for this film on this local date. */
export async function hasDiaryEntryOn(client: AuthenticatedClient, filmId: string, diaryDate: string): Promise<boolean> {
  return (await findDiaryEntryOn(client, filmId, diaryDate)) !== undefined;
}
