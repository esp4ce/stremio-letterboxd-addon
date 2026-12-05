import { describe, it, expect, vi } from 'vitest';
import { hasDiaryEntryOn } from '../../../../src/modules/stremio/action/diary-entry.js';
import type { AuthenticatedClient } from '../../../../src/modules/letterboxd/letterboxd.client.js';

function clientWith(items: Array<{ filmId: string; diaryDate?: string }>): AuthenticatedClient {
  return {
    getMemberLogEntries: vi.fn().mockResolvedValue({
      items: items.map((i, n) => ({
        id: `e${n}`,
        film: { id: i.filmId, name: 'F' },
        ...(i.diaryDate && { diaryDetails: { diaryDate: i.diaryDate } }),
      })),
    }),
  } as unknown as AuthenticatedClient;
}

describe('hasDiaryEntryOn', () => {
  it('is true when the film is in the diary on that date', async () => {
    expect(await hasDiaryEntryOn(clientWith([{ filmId: 'f1', diaryDate: '2026-12-04' }]), 'f1', '2026-12-04')).toBe(true);
  });

  it('is false for the same film on another day', async () => {
    expect(await hasDiaryEntryOn(clientWith([{ filmId: 'f1', diaryDate: '2026-12-03' }]), 'f1', '2026-12-04')).toBe(false);
  });

  it('is false for another film on the same day', async () => {
    expect(await hasDiaryEntryOn(clientWith([{ filmId: 'f2', diaryDate: '2026-12-04' }]), 'f1', '2026-12-04')).toBe(false);
  });

  it('is false for a review without a diary date', async () => {
    expect(await hasDiaryEntryOn(clientWith([{ filmId: 'f1' }]), 'f1', '2026-12-04')).toBe(false);
  });
});
