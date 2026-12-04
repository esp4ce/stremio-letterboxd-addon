import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  throttled,
  guardUpstream,
  isTransientUpstreamError,
  upstreamCooldownRemainingMs,
  resetUpstreamCooldown,
  UpstreamRateLimitedError,
} from '../../../src/lib/retry.js';
import { LetterboxdApiError } from '../../../src/modules/letterboxd/letterboxd.client.js';

// Body Cloudflare sends with an IP-level rate limit (error 1015), trimmed.
const cloudflare1015 = (retryAfter = 30) =>
  new LetterboxdApiError(429, 'Too Many Requests', {
    error_code: 1015,
    error_name: 'rate_limited',
    retryable: true,
    retry_after: retryAfter,
  });

beforeEach(() => {
  resetUpstreamCooldown();
});

afterEach(() => {
  vi.useRealTimers();
  resetUpstreamCooldown();
});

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

  it('does not hammer upstream with retries on a 429', async () => {
    const fn = vi.fn().mockRejectedValue(cloudflare1015());

    await expect(throttled(fn)).rejects.toThrow(LetterboxdApiError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('a 429 pauses every later call for the retry_after upstream asked for', async () => {
    await expect(throttled(() => Promise.reject(cloudflare1015(30)))).rejects.toThrow();

    const next = vi.fn().mockResolvedValue('ok');
    await expect(throttled(next)).rejects.toBeInstanceOf(UpstreamRateLimitedError);
    expect(next).not.toHaveBeenCalled();
    expect(upstreamCooldownRemainingMs()).toBeGreaterThan(29_000);
    expect(upstreamCooldownRemainingMs()).toBeLessThanOrEqual(30_000);
  });

  it('falls back to a short pause when upstream gives no retry_after', async () => {
    await expect(
      throttled(() => Promise.reject(new LetterboxdApiError(429, 'Too Many Requests'))),
    ).rejects.toThrow();

    expect(upstreamCooldownRemainingMs()).toBeGreaterThan(0);
    expect(upstreamCooldownRemainingMs()).toBeLessThanOrEqual(10_000);
  });

  it('lets calls through again once the pause is over', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await expect(throttled(() => Promise.reject(cloudflare1015(30)))).rejects.toThrow();

    vi.setSystemTime(Date.now() + 30_001);

    await expect(throttled(() => Promise.resolve('back'))).resolves.toBe('back');
  });

  it('handles concurrent calls without deadlock', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => throttled(() => Promise.resolve(i))),
    );

    expect(results).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe('guardUpstream', () => {
  it('skips the call while upstream is rate-limiting us', async () => {
    await expect(guardUpstream(() => Promise.reject(cloudflare1015()))).rejects.toThrow(LetterboxdApiError);

    const next = vi.fn().mockResolvedValue('ok');
    await expect(guardUpstream(next)).rejects.toBeInstanceOf(UpstreamRateLimitedError);
    expect(next).not.toHaveBeenCalled();
  });

  it('shares the pause with throttled calls', async () => {
    await expect(throttled(() => Promise.reject(cloudflare1015()))).rejects.toThrow();

    const error = await guardUpstream(() => Promise.resolve('ok')).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UpstreamRateLimitedError);
    expect((error as UpstreamRateLimitedError).retryAfterMs).toBeGreaterThan(29_000);
  });
});

describe('isTransientUpstreamError', () => {
  it.each([
    ['a 429', cloudflare1015()],
    ['a 502', new LetterboxdApiError(502, 'Bad Gateway')],
    ['a 503', new LetterboxdApiError(503, 'Service Unavailable')],
    ['the local pause', new UpstreamRateLimitedError(5_000)],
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
