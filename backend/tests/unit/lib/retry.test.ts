import { describe, it, expect, vi } from 'vitest';
import { throttled, withRateLimitRetry, isTransientUpstreamError } from '../../../src/lib/retry.js';
import { LetterboxdApiError } from '../../../src/modules/letterboxd/letterboxd.client.js';

const rateLimited = () => new LetterboxdApiError(429, 'Too Many Requests', { retry_after: 30 });

describe('throttled', () => {
  it('returns the result of a successful function', async () => {
    const result = await throttled(() => Promise.resolve('ok'));

    expect(result).toBe('ok');
  });

  it('propagates non-429 errors immediately', async () => {
    await expect(
      throttled(() => Promise.reject(new Error('network down'))),
    ).rejects.toThrow('network down');
  });

  it('propagates non-429 LetterboxdApiError without retry', async () => {
    const fn = vi.fn().mockRejectedValue(new LetterboxdApiError(500, 'server error'));

    await expect(throttled(fn)).rejects.toThrow(LetterboxdApiError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retries on 429 and succeeds on next attempt', async () => {
    let calls = 0;
    const result = await throttled(async () => {
      calls++;
      if (calls === 1) throw rateLimited();
      return 'recovered';
    });

    expect(result).toBe('recovered');
    expect(calls).toBe(2);
  }, 10_000);

  it('a 429 on one call does not hold back the next one', async () => {
    await expect(throttled(() => Promise.reject(new LetterboxdApiError(404, 'Not Found')))).rejects.toThrow();
    const first = throttled(async () => { throw rateLimited(); }).catch(() => 'gave up');
    const next = vi.fn().mockResolvedValue('ok');

    await expect(throttled(next)).resolves.toBe('ok');
    expect(next).toHaveBeenCalledTimes(1);
    await first;
  }, 15_000);

  it('handles concurrent calls without deadlock', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => throttled(() => Promise.resolve(i))),
    );

    expect(results).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe('withRateLimitRetry', () => {
  it('gives up after three retries on a persistent 429', async () => {
    const fn = vi.fn().mockRejectedValue(rateLimited());

    await expect(withRateLimitRetry(fn)).rejects.toThrow(LetterboxdApiError);
    expect(fn).toHaveBeenCalledTimes(4);
  }, 15_000);
});

describe('isTransientUpstreamError', () => {
  it.each([
    ['a 429', rateLimited()],
    ['a 502', new LetterboxdApiError(502, 'Bad Gateway')],
    ['a 503', new LetterboxdApiError(503, 'Service Unavailable')],
    ['a network failure', new TypeError('fetch failed')],
  ])('is true for %s', (_label, error) => {
    expect(isTransientUpstreamError(error)).toBe(true);
  });

  it.each([
    ['a 400', new LetterboxdApiError(400, 'Bad Request')],
    ['a 401', new LetterboxdApiError(401, 'Unauthorized')],
    ['a 404', new LetterboxdApiError(404, 'Not Found')],
    ['a plain error', new Error('boom')],
  ])('is false for %s', (_label, error) => {
    expect(isTransientUpstreamError(error)).toBe(false);
  });
});
