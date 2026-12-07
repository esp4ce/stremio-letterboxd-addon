import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { initDb, closeDb } from '../../../src/db/index.js';
import { createUser } from '../../../src/db/repositories/user.repository.js';

vi.mock('../../../src/modules/letterboxd/letterboxd.client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/modules/letterboxd/letterboxd.client.js')>();
  return { ...actual, refreshAccessToken: vi.fn(), authenticateAsApp: vi.fn(), createAuthenticatedClient: vi.fn(() => ({})) };
});

import { refreshAccessToken, authenticateAsApp, LetterboxdApiError } from '../../../src/modules/letterboxd/letterboxd.client.js';
import { createClientForUser } from '../../../src/modules/stremio/user-client.service.js';
import { getAppToken } from '../../../src/lib/app-client.js';

// Prod, 5–6 Dec: upstream blocks the token endpoint for ~60 s once it gets ~10 calls a
// minute. 82% of refreshes retried at +1/+2/+4 s still failed, inside the block.

const mockRefresh = vi.mocked(refreshAccessToken);
const rateLimited = () => new LetterboxdApiError(429, 'Too Many Requests', { retry_after: 30 }, '/auth/token');

describe('token endpoint under an upstream block', () => {
  beforeAll(() => initDb());
  afterAll(() => closeDb());
  // The block is process-wide: each test starts two minutes after the previous one's.
  let clock = Date.now();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    clock += 120_000;
    vi.setSystemTime(clock);
  });
  afterEach(() => {
    mockRefresh.mockReset();
    vi.useRealTimers();
  });

  it('does not retry a refresh that upstream rate-limited', async () => {
    const user = createUser({ letterboxdId: 'blk-1', letterboxdUsername: 'blk1', refreshToken: 'r-blk-1' });
    mockRefresh.mockRejectedValue(rateLimited());

    await expect(createClientForUser(user)).rejects.toMatchObject({ status: 429 });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('asks no member token for a minute after upstream rate-limited one, then asks again', async () => {
    const first = createUser({ letterboxdId: 'blk-2a', letterboxdUsername: 'blk2a', refreshToken: 'r-blk-2a' });
    const second = createUser({ letterboxdId: 'blk-2b', letterboxdUsername: 'blk2b', refreshToken: 'r-blk-2b' });
    mockRefresh.mockRejectedValueOnce(rateLimited());
    await createClientForUser(first).catch(() => {});

    vi.advanceTimersByTime(59_000);
    await expect(createClientForUser(second)).rejects.toMatchObject({ status: 429 });
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1_000);
    mockRefresh.mockResolvedValueOnce({ access_token: 'a', refresh_token: 'r-blk-2b', expires_in: 3600, token_type: 'Bearer' });
    await expect(createClientForUser(second)).resolves.toBeDefined();
    expect(mockRefresh).toHaveBeenCalledTimes(2);
  });

  it('holds the app token request too: every grant shares the same upstream counter', async () => {
    const user = createUser({ letterboxdId: 'blk-3', letterboxdUsername: 'blk3', refreshToken: 'r-blk-3' });
    mockRefresh.mockRejectedValueOnce(rateLimited());
    await createClientForUser(user).catch(() => {});

    await expect(getAppToken()).rejects.toMatchObject({ status: 429 });
    expect(vi.mocked(authenticateAsApp)).not.toHaveBeenCalled();
  });

  // Prod, 6 Dec 15:42: the app token came up for renewal 9 s into a block; every public
  // catalogue answered 500 for 50 s, while the token it held was still good for a minute.
  it('keeps serving the app token it holds when its renewal falls in a block', async () => {
    const mockApp = vi.mocked(authenticateAsApp);
    mockApp.mockResolvedValueOnce({ access_token: 'app-1', token_type: 'Bearer', expires_in: 3600 });
    expect(await getAppToken()).toBe('app-1');

    vi.advanceTimersByTime(3600_000 - 50_000);
    const user = createUser({ letterboxdId: 'blk-4', letterboxdUsername: 'blk4', refreshToken: 'r-blk-4' });
    mockRefresh.mockRejectedValueOnce(rateLimited());
    await createClientForUser(user).catch(() => {});

    expect(await getAppToken()).toBe('app-1');

    vi.advanceTimersByTime(60_000);
    mockApp.mockResolvedValueOnce({ access_token: 'app-2', token_type: 'Bearer', expires_in: 3600 });
    expect(await getAppToken()).toBe('app-2');
    expect(mockApp).toHaveBeenCalledTimes(2);
  });
});

// Prod, 6 Dec: a block follows 9–12 calls sent in the previous 60 s, and each one refuses
// every grant for a minute. Holding the 10th call back costs less than the block it starts.
describe('token endpoint pacing', () => {
  beforeAll(() => initDb());
  afterAll(() => closeDb());
  let clock = Date.now() + 2 * 3_600_000;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] });
    clock += 120_000;
    vi.setSystemTime(clock);
    mockRefresh.mockResolvedValue({ access_token: 'a', refresh_token: 'r', expires_in: 3600, token_type: 'Bearer' });
  });
  afterEach(() => {
    mockRefresh.mockReset();
    vi.useRealTimers();
  });

  const members = (prefix: string, n: number) =>
    Array.from({ length: n }, (_, i) =>
      createUser({ letterboxdId: `${prefix}-${i}`, letterboxdUsername: `${prefix}${i}`, refreshToken: `r-${prefix}-${i}` }),
    );

  it('sends at most 9 calls a minute, and refuses the next one without asking upstream', async () => {
    const [tenth, ...nine] = members('pace1', 10);
    await Promise.all(nine.map((m) => createClientForUser(m)));
    expect(mockRefresh).toHaveBeenCalledTimes(9);

    await expect(createClientForUser(tenth!)).rejects.toMatchObject({ status: 429 });
    expect(mockRefresh).toHaveBeenCalledTimes(9);
  });

  it('waits for a slot a few seconds away instead of refusing', async () => {
    const [tenth, ...nine] = members('pace2', 10);
    await Promise.all(nine.map((m) => createClientForUser(m)));

    vi.advanceTimersByTime(56_000);
    const waiting = createClientForUser(tenth!);
    await vi.advanceTimersByTimeAsync(3_999);
    expect(mockRefresh).toHaveBeenCalledTimes(9);

    await vi.advanceTimersByTimeAsync(1);
    await expect(waiting).resolves.toBeDefined();
    expect(mockRefresh).toHaveBeenCalledTimes(10);
  });

  it('sends nothing after its wait if upstream started a block meanwhile', async () => {
    const [tenth, ...nine] = members('pace3', 10);
    const lastCall = Promise.withResolvers<never>();
    mockRefresh.mockImplementationOnce(() => lastCall.promise);
    const pending = nine.map((m) => createClientForUser(m).catch(() => {}));

    vi.advanceTimersByTime(57_000);
    const waiting = createClientForUser(tenth!);
    lastCall.reject(rateLimited());
    await Promise.all(pending);
    await vi.advanceTimersByTimeAsync(3_000);

    await expect(waiting).rejects.toMatchObject({ status: 429 });
    expect(mockRefresh).toHaveBeenCalledTimes(9);
  });
});
