import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { initDb, closeDb } from '../../../src/db/index.js';
import { createUser } from '../../../src/db/repositories/user.repository.js';

vi.mock('../../../src/modules/letterboxd/letterboxd.client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/modules/letterboxd/letterboxd.client.js')>();
  return { ...actual, refreshAccessToken: vi.fn(), createAuthenticatedClient: vi.fn(() => ({})) };
});

import { refreshAccessToken, createAuthenticatedClient, LetterboxdApiError } from '../../../src/modules/letterboxd/letterboxd.client.js';
import { createClientForUser } from '../../../src/modules/stremio/user-client.service.js';

const mockRefresh = vi.mocked(refreshAccessToken);
const mockCreateClient = vi.mocked(createAuthenticatedClient);

describe('createClientForUser when upstream rate-limits the token refresh', () => {
  beforeAll(() => initDb());
  afterAll(() => closeDb());
  afterEach(() => mockRefresh.mockReset());

  it('retries the refresh instead of failing the catalog', async () => {
    const user = createUser({ letterboxdId: 'rl-1', letterboxdUsername: 'rl1', refreshToken: 'refresh-rl-1' });
    mockRefresh
      .mockRejectedValueOnce(new LetterboxdApiError(429, 'Too Many Requests', { retry_after: 30 }))
      .mockResolvedValueOnce({ access_token: 'a', refresh_token: 'refresh-rl-1', expires_in: 3600, token_type: 'Bearer' });

    await expect(createClientForUser(user)).resolves.toBeDefined();
    expect(mockRefresh).toHaveBeenCalledTimes(2);
  }, 10_000);

  it('throttles the calls of a client reused from the cache, like a fresh one', async () => {
    const user = createUser({ letterboxdId: 'rl-2', letterboxdUsername: 'rl2', refreshToken: 'refresh-rl-2' });
    mockRefresh.mockResolvedValueOnce({ access_token: 'a', refresh_token: 'refresh-rl-2', expires_in: 3600, token_type: 'Bearer' });
    const getWatchlist = vi.fn()
      .mockRejectedValueOnce(new LetterboxdApiError(429, 'Too Many Requests'))
      .mockResolvedValueOnce({ items: [] });
    mockCreateClient.mockReturnValueOnce({ getWatchlist } as never);

    await createClientForUser(user);
    const reused = await createClientForUser(user);

    // Only a throttled call is retried on a 429.
    await expect(reused.getWatchlist({})).resolves.toEqual({ items: [] });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(getWatchlist).toHaveBeenCalledTimes(2);
  }, 10_000);
});
