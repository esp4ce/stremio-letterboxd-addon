import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setupServer } from 'msw/node';
import { http, HttpResponse, delay } from 'msw';
import { configure } from '@esp4ce/letterboxd-client';
import { callWithAppToken } from '../../../src/lib/app-client.js';
import { LetterboxdApiError } from '../../../src/modules/letterboxd/letterboxd.client.js';
import { catalogConfig } from '../../../src/config/index.js';

let tokenRequests = 0;

const server = setupServer(
  http.post('*/auth/token', async () => {
    tokenRequests++;
    await delay(50);
    return HttpResponse.json({ access_token: `app-token-${tokenRequests}`, token_type: 'Bearer', expires_in: 3600 });
  }),
);

beforeAll(() => {
  configure({ clientId: catalogConfig.clientId, clientSecret: catalogConfig.clientSecret, userAgent: catalogConfig.userAgent });
  server.listen({ onUnhandledRequest: 'error' });
});
afterAll(() => server.close());

describe('app token', () => {
  it('asks upstream for one token when many requests need it at once', async () => {
    const tokens = await Promise.all(
      Array.from({ length: 10 }, () => callWithAppToken(async (token) => token)),
    );

    expect(tokens).toEqual(Array(10).fill('app-token-1'));
    expect(tokenRequests).toBe(1);
  });

  it('asks for one new token when upstream rejects the current one for many requests', async () => {
    tokenRequests = 1;
    const rejected = 'app-token-1';

    const tokens = await Promise.all(
      Array.from({ length: 10 }, () =>
        callWithAppToken(async (token) => {
          if (token === rejected) throw new LetterboxdApiError(401, 'Unauthorized');
          return token;
        }),
      ),
    );

    expect(tokens).toEqual(Array(10).fill('app-token-2'));
    expect(tokenRequests).toBe(2);
  });
});
