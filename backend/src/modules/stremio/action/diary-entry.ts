import type { AuthenticatedClient } from '../../letterboxd/letterboxd.client.js';

/**
 * Whether the member already has a Diary Entry for this film on this local date.
 * Only the latest entries are checked: a same-day duplicate is always recent.
 */
export async function hasDiaryEntryOn(client: AuthenticatedClient, filmId: string, diaryDate: string): Promise<boolean> {
  const recent = await client.getMemberLogEntries({ perPage: 20 });
  return recent.items.some((e) => e.film.id === filmId && e.diaryDetails?.diaryDate === diaryDate);
}
