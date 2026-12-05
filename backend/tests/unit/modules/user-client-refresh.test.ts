import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { initDb, closeDb } from '../../../src/db/index.js';
import { createUser } from '../../../src/db/repositories/user.repository.js';

vi.mock('../../../src/modules/letterboxd/letterboxd.client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/modules/letterboxd/letterboxd.client.js')>();
  return { ...actual, refreshAccessToken: vi.fn(), createAuthenticatedClient: vi.fn(() => ({})) };
});

import { refreshAccessToken, LetterboxdApiError } from '../../../src/modules/letterboxd/letterboxd.client.js';
import { createClientForUser, SessionExpiredError } from '../../../src/modules/stremio/user-client.service.js';

// In prod, 1,041 of 1,194 upstream errors in 16 minutes were 429s on the token endpoint,
// which sign-ins also use. A Board fires dozens of catalogs at once; each one refreshed
// the member's token on its own, and the client cache kept only 50 members.

const mockRefresh = vi.mocked(refreshAccessToken);
const tokens = (n: string) => ({ access_token: `a-${n}`, refresh_token: `r-${n}`, expires_in: 3600, token_type: 'Bearer' });

describe('member token refresh', () => {
  beforeAll(() => initDb());
  afterAll(() => closeDb());
  afterEach(() => mockRefresh.mockReset());

  it('refreshes once when a Board asks for many catalogs at the same time', async () => {
    const user = createUser({ letterboxdId: 'rf-burst', letterboxdUsername: 'rfburst', refreshToken: 'r-burst' });
    mockRefresh.mockImplementation(async () => tokens('burst'));

    await Promise.all(Array.from({ length: 40 }, () => createClientForUser(user)));

    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('keeps the tokens of a few hundred active members', async () => {
    // ~200 to 500 distinct members per hour use their catalogs in prod.
    const users = Array.from({ length: 300 }, (_, i) =>
      createUser({ letterboxdId: `rf-many-${i}`, letterboxdUsername: `rfmany${i}`, refreshToken: `r-many-${i}` }),
    );
    mockRefresh.mockImplementation(async () => tokens('many'));

    for (const user of users) await createClientForUser(user);
    await createClientForUser(users[0]!);

    expect(mockRefresh).toHaveBeenCalledTimes(300);
  });

  it('reports an expired session to every waiting catalog, then tries again later', async () => {
    const user = createUser({ letterboxdId: 'rf-expired', letterboxdUsername: 'rfexpired', refreshToken: 'r-expired' });
    mockRefresh.mockRejectedValue(new LetterboxdApiError(400, 'Bad Request', { error: 'invalid_grant' }));

    const results = await Promise.allSettled(Array.from({ length: 5 }, () => createClientForUser(user)));
    expect(results.every((r) => r.status === 'rejected' && r.reason instanceof SessionExpiredError)).toBe(true);
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    await createClientForUser(user).catch(() => {});
    expect(mockRefresh).toHaveBeenCalledTimes(2);
  });
});
