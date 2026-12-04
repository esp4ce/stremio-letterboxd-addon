import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { initDb, closeDb } from '../../../src/db/index.js';
import { createUser } from '../../../src/db/repositories/user.repository.js';

vi.mock('../../../src/modules/letterboxd/letterboxd.client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/modules/letterboxd/letterboxd.client.js')>();
  return { ...actual, refreshAccessToken: vi.fn() };
});

import { refreshAccessToken, LetterboxdApiError } from '../../../src/modules/letterboxd/letterboxd.client.js';
import { createClientForUser } from '../../../src/modules/stremio/user-client.service.js';
import { resetUpstreamCooldown, throttled, UpstreamRateLimitedError } from '../../../src/lib/retry.js';

const mockRefresh = vi.mocked(refreshAccessToken);

describe('createClientForUser while upstream rate-limits us', () => {
  beforeAll(() => initDb());
  afterAll(() => closeDb());
  afterEach(() => {
    resetUpstreamCooldown();
    vi.clearAllMocks();
  });

  it('does not refresh the token during the pause', async () => {
    const user = createUser({ letterboxdId: 'rl-1', letterboxdUsername: 'rl1', refreshToken: 'refresh-rl-1' });
    await expect(
      throttled(() => Promise.reject(new LetterboxdApiError(429, 'Too Many Requests', { retry_after: 30 }))),
    ).rejects.toThrow();

    await expect(createClientForUser(user)).rejects.toBeInstanceOf(UpstreamRateLimitedError);
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('starts the pause when the token refresh itself is rate-limited', async () => {
    const user = createUser({ letterboxdId: 'rl-2', letterboxdUsername: 'rl2', refreshToken: 'refresh-rl-2' });
    mockRefresh.mockRejectedValueOnce(new LetterboxdApiError(429, 'Too Many Requests', { retry_after: 30 }));

    await expect(createClientForUser(user)).rejects.toBeInstanceOf(LetterboxdApiError);

    const next = vi.fn().mockResolvedValue('ok');
    await expect(throttled(next)).rejects.toBeInstanceOf(UpstreamRateLimitedError);
    expect(next).not.toHaveBeenCalled();
  });
});
