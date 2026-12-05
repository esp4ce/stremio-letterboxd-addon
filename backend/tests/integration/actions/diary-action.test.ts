import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { buildApp } from '../../../src/app.js';
import { initDb, closeDb } from '../../../src/db/index.js';
import { createUser, updateUserPreferences } from '../../../src/db/repositories/user.repository.js';
import type { UserPreferences } from '../../../src/db/repositories/user.repository.js';
import { signAction } from '../../../src/lib/action-sign.js';
import type { FastifyInstance } from 'fastify';

const { getEntitlementMock, client, trackEventMock } = vi.hoisted(() => ({
  getEntitlementMock: vi.fn(),
  trackEventMock: vi.fn(),
  client: {
    getMemberLogEntries: vi.fn(),
    getFilmRelationship: vi.fn(),
    createDiaryEntry: vi.fn(),
  },
}));

vi.mock('../../../src/modules/billing/billing.service.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/modules/billing/billing.service.js')>();
  return { ...actual, getEntitlement: getEntitlementMock };
});

vi.mock('../../../src/modules/stremio/user-client.service.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/modules/stremio/user-client.service.js')>();
  return { ...actual, createClientForUser: vi.fn().mockResolvedValue(client) };
});

vi.mock('../../../src/lib/metrics.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/lib/metrics.js')>();
  return { ...actual, trackEvent: trackEventMock };
});

const FILM = 'f29Ts';

describe('diary action routes', () => {
  let app: FastifyInstance;
  let userId: string;
  let tok: string;

  const page = () => app.inject({ method: 'GET', url: `/action/${userId}/diary/${FILM}?imdb=tt0087884&name=Paris%2C%20Texas&tok=${tok}` });
  const submit = (query: string) =>
    app.inject({ method: 'GET', url: `/action/${userId}/diary/${FILM}/submit?${query}&imdb=tt0087884&tok=${tok}` });
  const setTimezone = (timezone?: string) =>
    updateUserPreferences(userId, { ...(timezone && { timezone }) } as unknown as UserPreferences);
  const events = () => trackEventMock.mock.calls.map((c) => c[0]);

  beforeAll(async () => {
    initDb();
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    closeDb();
  });

  let n = 0;
  beforeEach(() => {
    n += 1;
    userId = createUser({ letterboxdId: `diary-user-${n}`, letterboxdUsername: `diaryuser${n}`, refreshToken: 'fake' }).id;
    tok = signAction(userId, FILM, 'diary');
    vi.clearAllMocks();
    getEntitlementMock.mockResolvedValue(true);
    client.getMemberLogEntries.mockResolvedValue({ items: [] });
    client.getFilmRelationship.mockResolvedValue({ watched: false });
    client.createDiaryEntry.mockResolvedValue({ id: 'e1' });
    setTimezone('Europe/Paris');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-04T10:00:00.000Z'));
  });

  afterEach(() => vi.useRealTimers());

  it('rejects a missing or wrong token on both routes', async () => {
    for (const url of [
      `/action/${userId}/diary/${FILM}`,
      `/action/${userId}/diary/${FILM}?tok=0000000000000000`,
      `/action/${userId}/diary/${FILM}/submit?rating=none&like=0&tok=0000000000000000`,
      `/action/${userId}/diary/${FILM}/submit?rating=none&like=0&tok=${signAction(userId, FILM, 'watched')}`,
    ]) {
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(403);
    }
  });

  it('shows the supporter offer to a non-supporter and writes nothing', async () => {
    getEntitlementMock.mockResolvedValue(false);
    for (const res of [await page(), await submit('rating=4&like=1')]) {
      expect(res.statusCode).toBe(200);
      expect(res.body).toContain('Log to Diary needs a supporter subscription.');
    }
    expect(client.createDiaryEntry).not.toHaveBeenCalled();
    expect(events()).toEqual(['diary_locked_click', 'diary_locked_click']);
  });

  it('shows the supporter offer, not an error, when supporter access cannot be checked', async () => {
    getEntitlementMock.mockRejectedValue(new Error('billing down'));
    const res = await submit('rating=4&like=1');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Log to Diary needs a supporter subscription.');
    expect(client.createDiaryEntry).not.toHaveBeenCalled();
  });

  it('shows the log page to a supporter', async () => {
    const res = await page();
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Paris, Texas');
    expect(res.body).toContain('Log without rating');
  });

  it('writes one dated entry with rating and like', async () => {
    const res = await submit('rating=3.5&like=1');
    expect(client.createDiaryEntry).toHaveBeenCalledTimes(1);
    expect(client.createDiaryEntry).toHaveBeenCalledWith({ filmId: FILM, diaryDate: '2026-12-04', rewatch: false, rating: 3.5, like: true });
    expect(events()).toEqual(['action_diary']);

    // Post/redirect/get: reloading the page the member lands on never writes again.
    expect(res.statusCode).toBe(303);
    const done = await app.inject({ method: 'GET', url: res.headers.location as string });
    expect(done.statusCode).toBe(200);
    expect(done.body).toContain('Logged to your diary');
    expect(done.body).toContain('4 Dec 2026');
    await app.inject({ method: 'GET', url: res.headers.location as string });
    expect(client.createDiaryEntry).toHaveBeenCalledTimes(1);
  });

  it('sends neither rating nor like when logging without rating', async () => {
    await submit('rating=none&like=0');
    const entry = client.createDiaryEntry.mock.calls[0]![0];
    expect(entry).toEqual({ filmId: FILM, diaryDate: '2026-12-04', rewatch: false });
    expect('rating' in entry).toBe(false);
    expect('like' in entry).toBe(false);
  });

  it('logs a rewatch when the film was already watched', async () => {
    client.getFilmRelationship.mockResolvedValue({ watched: true });
    await submit('rating=none&like=0');
    expect(client.createDiaryEntry.mock.calls[0]![0].rewatch).toBe(true);
  });

  it('dates the entry in the member timezone, UTC without one', async () => {
    vi.setSystemTime(new Date('2026-12-05T07:30:00.000Z')); // 23:30 on the 4th in Los Angeles
    setTimezone('America/Los_Angeles');
    await submit('rating=none&like=0');
    expect(client.createDiaryEntry.mock.calls[0]![0].diaryDate).toBe('2026-12-04');

    setTimezone(undefined);
    await submit('rating=none&like=0');
    expect(client.createDiaryEntry.mock.calls[1]![0].diaryDate).toBe('2026-12-05');
  });

  it('asks before logging the same film twice on the same day', async () => {
    client.getMemberLogEntries.mockResolvedValue({ items: [{ film: { id: FILM }, diaryDetails: { diaryDate: '2026-12-04' } }] });

    const res = await submit('rating=4&like=1');
    expect(res.body).toContain('Already in your diary today');
    expect(res.body).toContain('again=1');
    expect(client.createDiaryEntry).not.toHaveBeenCalled();
    expect(events()).toEqual(['diary_duplicate_shown']);

    trackEventMock.mockClear();
    await submit('rating=4&like=1&again=1');
    expect(client.createDiaryEntry).toHaveBeenCalledTimes(1);
    expect(events()).toEqual(['action_diary', 'diary_log_again']);
  });

  it('writes once when the same submit link is opened twice', async () => {
    await submit('rating=4&like=0');
    client.getMemberLogEntries.mockResolvedValue({ items: [{ film: { id: FILM }, diaryDetails: { diaryDate: '2026-12-04' } }] });
    const second = await submit('rating=4&like=0');
    expect(client.createDiaryEntry).toHaveBeenCalledTimes(1);
    expect(second.body).toContain('Already in your diary today');
  });

  it('writes once when two submits arrive together', async () => {
    let finish!: () => void;
    client.createDiaryEntry.mockImplementation(() => new Promise((resolve) => { finish = () => resolve({ id: 'e1' }); }));
    const first = submit('rating=4&like=0');
    await vi.waitFor(() => expect(client.createDiaryEntry).toHaveBeenCalledTimes(1));
    const second = await submit('rating=4&like=0&again=1');
    finish();
    await first;
    expect(client.createDiaryEntry).toHaveBeenCalledTimes(1);
    expect(second.body).toContain('Already in your diary today');
  });

  it('treats a film just logged as already in the diary even if the diary lags behind', async () => {
    await submit('rating=4&like=0');
    const second = await submit('rating=4&like=0'); // upstream list still empty
    expect(client.createDiaryEntry).toHaveBeenCalledTimes(1);
    expect(second.body).toContain('Already in your diary today');
  });

  it('caps diary entries from Stremio at ten a day', async () => {
    for (let i = 0; i < 10; i++) await submit('rating=none&like=0&again=1');
    expect(client.createDiaryEntry).toHaveBeenCalledTimes(10);
    const res = await submit('rating=none&like=0&again=1');
    expect(res.statusCode).toBe(429);
    expect(client.createDiaryEntry).toHaveBeenCalledTimes(10);
  });

  it('rejects a done page with a wrong token', async () => {
    const res = await app.inject({ method: 'GET', url: `/action/${userId}/diary/${FILM}/done?date=2026-12-04&tok=0000000000000000` });
    expect(res.statusCode).toBe(403);
  });

  it.each(['rating=7&like=0', 'rating=abc&like=0', 'rating=4&like=yes', 'rating=0&like=0', 'like=0', 'rating=4&like=1&again=2'])(
    'rejects a tampered query (%s)',
    async (query) => {
      const res = await submit(query);
      expect(res.statusCode).toBe(400);
      expect(client.createDiaryEntry).not.toHaveBeenCalled();
    },
  );

  it('rechecks supporter access on submit', async () => {
    expect((await page()).body).toContain('Log without rating');
    getEntitlementMock.mockResolvedValue(false);
    const res = await submit('rating=4&like=1');
    expect(res.body).toContain('Log to Diary needs a supporter subscription.');
    expect(client.createDiaryEntry).not.toHaveBeenCalled();
  });

  it('reports a failed write', async () => {
    client.createDiaryEntry.mockRejectedValue(new Error('upstream'));
    const res = await submit('rating=4&like=1');
    expect(res.statusCode).toBe(500);
    expect(res.body).toContain('Could not update Letterboxd. Please try again.');
  });
});
