import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import { configure, getListEntries, LetterboxdApiError } from '@esp4ce/letterboxd-client';

// Upstream errors were logged with a status but no endpoint, so the 429s could not be
// attributed to a feature (catalogs, film pages, recommendations...).

const RATE_LIMITED = { status: 429, error_code: 1015, error_name: 'rate_limited', retryable: true, retry_after: 30 };

const server = setupServer(
  http.get('*/list/:id/entries', () => HttpResponse.json(RATE_LIMITED, { status: 429 })),
);

const errors: Array<{ obj: unknown; msg?: string }> = [];
const capture = {
  info: () => {},
  debug: () => {},
  warn: () => {},
  error: (obj: unknown, msg?: string) => {
    errors.push({ obj, msg });
  },
};

beforeAll(() => {
  configure({ clientId: 'test', clientSecret: 'test', userAgent: 'test', logger: capture });
  server.listen({ onUnhandledRequest: 'bypass' });
});

afterAll(() => server.close());

describe('upstream error log', () => {
  it('names the endpoint, without its query string', async () => {
    const err = await getListEntries('token', 'abcd', { cursor: 'start=100' }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(LetterboxdApiError);
    expect((err as LetterboxdApiError & { path?: string }).path).toBe('/list/abcd/entries');
    expect(errors.at(-1)?.obj).toMatchObject({ status: 429, path: '/list/abcd/entries' });
  });
});
