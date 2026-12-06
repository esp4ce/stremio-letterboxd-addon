import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { initDb, closeDb } from '../../../../src/db/index.js';
import { findUserByLetterboxdId } from '../../../../src/db/repositories/user.repository.js';

// Mock the client module before importing the service
vi.mock('../../../../src/modules/letterboxd/letterboxd.client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../src/modules/letterboxd/letterboxd.client.js')>();
  return {
    authenticateWithPassword: vi.fn(),
    getCurrentUser: vi.fn(),
    createAuthenticatedClient: vi.fn(),
    LetterboxdApiError: actual.LetterboxdApiError,
    TwoFactorRequiredError: actual.TwoFactorRequiredError,
  };
});

import { loginUser, AuthenticationError } from '../../../../src/modules/auth/auth.service.js';
import {
  authenticateWithPassword,
  getCurrentUser,
  createAuthenticatedClient,
  LetterboxdApiError,
  TwoFactorRequiredError,
} from '../../../../src/modules/letterboxd/letterboxd.client.js';

const mockAuth = vi.mocked(authenticateWithPassword);
const mockGetUser = vi.mocked(getCurrentUser);
const mockCreateClient = vi.mocked(createAuthenticatedClient);

function stubSuccessfulAuth() {
  mockAuth.mockResolvedValue({
    access_token: 'test-access',
    refresh_token: 'test-refresh',
    token_type: 'Bearer',
    expires_in: 3600,
  });

  mockGetUser.mockResolvedValue({
    member: {
      id: 'lbxd-user-1',
      username: 'alice',
      displayName: 'Alice',
    },
  } as never);

  mockCreateClient.mockReturnValue({
    getUserLists: vi.fn().mockResolvedValue({
      items: [{ id: 'list-1', name: 'Favorites', filmCount: 5 }],
    }),
  } as never);
}

describe('auth.service — loginUser', () => {
  // The token endpoint block is process-wide: each test starts two minutes after the last.
  let clock = Date.now();
  beforeEach(() => {
    initDb();
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    clock += 120_000;
    vi.setSystemTime(clock);
  });

  afterEach(() => {
    closeDb();
    vi.useRealTimers();
  });

  it('returns AuthResult on successful login', async () => {
    stubSuccessfulAuth();

    const result = await loginUser('alice', 'password123');

    expect(result.userToken).toBeDefined();
    expect(result.manifestUrl).toContain('/stremio/');
    expect(result.manifestUrl).toContain('/manifest.json');
    expect(result.user.username).toBe('alice');
    expect(result.user.displayName).toBe('Alice');
    expect(result.lists).toHaveLength(1);
    expect(result.lists[0]!.name).toBe('Favorites');
  });

  it('upserts user in DB on success', async () => {
    stubSuccessfulAuth();

    await loginUser('alice', 'password123');

    const dbUser = findUserByLetterboxdId('lbxd-user-1');
    expect(dbUser).not.toBeNull();
    expect(dbUser!.letterboxd_username).toBe('alice');
  });

  it('throws 2FA_REQUIRED when two-factor is needed', async () => {
    mockAuth.mockRejectedValue(new TwoFactorRequiredError());

    await expect(loginUser('alice', 'password123')).rejects.toThrow(AuthenticationError);
    await expect(loginUser('alice', 'password123')).rejects.toMatchObject({
      code: '2FA_REQUIRED',
    });
  });

  it('throws INVALID_CREDENTIALS on 401 response', async () => {
    mockAuth.mockRejectedValue(new LetterboxdApiError(401, 'Unauthorized'));

    await expect(loginUser('alice', 'wrong')).rejects.toThrow(AuthenticationError);
    await expect(loginUser('alice', 'wrong')).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
  });

  it('throws INVALID_CREDENTIALS on 400 response', async () => {
    mockAuth.mockRejectedValue(new LetterboxdApiError(400, 'Bad request'));

    await expect(loginUser('alice', 'wrong')).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
  });

  it('throws SERVICE_ERROR on unexpected errors', async () => {
    mockAuth.mockRejectedValue(new Error('Network failure'));

    await expect(loginUser('alice', 'password123')).rejects.toThrow(AuthenticationError);
    await expect(loginUser('alice', 'password123')).rejects.toMatchObject({
      code: 'SERVICE_ERROR',
    });
  });

  it('throws PROFILE_ERROR when user profile fetch fails', async () => {
    mockAuth.mockResolvedValue({
      access_token: 'test-access',
      refresh_token: 'test-refresh',
      token_type: 'Bearer',
      expires_in: 3600,
    });
    mockGetUser.mockRejectedValue(new Error('profile fetch failed'));

    await expect(loginUser('alice', 'password123')).rejects.toMatchObject({
      code: 'PROFILE_ERROR',
    });
  });

  it('still succeeds when list fetch fails', async () => {
    stubSuccessfulAuth();
    mockCreateClient.mockReturnValue({
      getUserLists: vi.fn().mockRejectedValue(new Error('lists unavailable')),
    } as never);

    const result = await loginUser('alice', 'password123');

    expect(result.lists).toEqual([]);
    expect(result.userToken).toBeDefined();
  });

  it('forwards totp parameter to authenticateWithPassword', async () => {
    stubSuccessfulAuth();

    await loginUser('alice', 'password123', '123456');

    expect(mockAuth).toHaveBeenCalledWith('alice', 'password123', '123456');
  });

  describe('when upstream is unreliable', () => {
    const rateLimited = (retryAfterSeconds?: number) => {
      const body = retryAfterSeconds === undefined ? undefined : { retry_after: retryAfterSeconds };
      return new LetterboxdApiError(429, 'Too Many Requests', body, '/auth/token');
    };

    it('retries once after a network failure and logs the user in', async () => {
      stubSuccessfulAuth();
      mockAuth.mockRejectedValueOnce(new TypeError('fetch failed'));

      const result = await loginUser('alice', 'password123');

      expect(result.user.username).toBe('alice');
      expect(mockAuth).toHaveBeenCalledTimes(2);
    });

    it('reports UPSTREAM_UNAVAILABLE when upstream keeps failing', async () => {
      mockAuth.mockRejectedValue(new LetterboxdApiError(503, 'Service Unavailable'));

      await expect(loginUser('alice', 'password123')).rejects.toMatchObject({
        code: 'UPSTREAM_UNAVAILABLE',
      });
      expect(mockAuth).toHaveBeenCalledTimes(2);
    });

    // Upstream blocks its token endpoint for ~60 s (measured), whatever retry_after says:
    // a sign-in retried a few seconds later failed in 26 of 31 cases (5–6 Dec).
    it('does not retry a rate-limited sign-in, and asks to wait for the whole block', async () => {
      mockAuth.mockRejectedValue(rateLimited(30));

      const error = await loginUser('alice', 'password123').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(AuthenticationError);
      expect(error).toMatchObject({ code: 'RATE_LIMITED', retryAfterSeconds: 60 });
      expect(mockAuth).toHaveBeenCalledTimes(1);
    });

    it('answers a sign-in during the block at once, without asking upstream', async () => {
      mockAuth.mockRejectedValueOnce(rateLimited(30));
      await loginUser('alice', 'password123').catch(() => {});
      vi.advanceTimersByTime(20_000);

      const error = await loginUser('bob', 'password123').catch((e: unknown) => e);

      expect(error).toMatchObject({ code: 'RATE_LIMITED', retryAfterSeconds: 40 });
      expect(mockAuth).toHaveBeenCalledTimes(1);
    });

    it('reports RATE_LIMITED when the profile fetch is rate-limited', async () => {
      stubSuccessfulAuth();
      mockGetUser.mockRejectedValue(rateLimited(30));

      await expect(loginUser('alice', 'password123')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    }, 15_000);
  });
});
