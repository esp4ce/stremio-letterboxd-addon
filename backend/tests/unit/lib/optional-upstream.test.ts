import { describe, it, expect, vi } from 'vitest';
import { throttled, optionalUpstream } from '../../../src/lib/retry.js';
import { LetterboxdApiError } from '../../../src/modules/letterboxd/letterboxd.client.js';

// A film page's Letterboxd extras (rating badge, reviews, link) are optional; catalogs
// are not. In prod film pages made most upstream calls and their 429 retries held the
// slots catalogs were waiting on, so watchlists came back empty.

const rateLimited = () => new LetterboxdApiError(429, 'Too Many Requests');

describe('optional upstream calls', () => {
  it('give up on a 429 at once instead of retrying', async () => {
    const fn = vi.fn().mockRejectedValue(rateLimited());

    await expect(optionalUpstream(() => throttled(fn))).rejects.toThrow();

    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('wait behind calls a catalog needs when every slot is taken', async () => {
    const releases: Array<() => void> = [];
    let started = 0;
    const blockers = Array.from({ length: 6 }, () =>
      throttled(() => {
        started++;
        return new Promise<void>((resolve) => releases.push(resolve));
      }),
    );
    await vi.waitFor(() => expect(started).toBe(6), { timeout: 5_000, interval: 20 });

    const order: string[] = [];
    const optional = optionalUpstream(() => throttled(async () => { order.push('film page'); }));
    const needed = throttled(async () => { order.push('catalog'); });

    releases.shift()!();
    await vi.waitFor(() => expect(order).toHaveLength(1), { timeout: 5_000, interval: 20 });
    expect(order[0]).toBe('catalog');

    releases.forEach((release) => release());
    await Promise.all([...blockers, optional, needed]);
  }, 15_000);

  it('stop waiting for a slot after a short while, so the film page still answers', async () => {
    const releases: Array<() => void> = [];
    let started = 0;
    const blockers = Array.from({ length: 6 }, () =>
      throttled(() => {
        started++;
        return new Promise<void>((resolve) => releases.push(resolve));
      }),
    );
    await vi.waitFor(() => expect(started).toBe(6), { timeout: 5_000, interval: 20 });

    const fn = vi.fn().mockResolvedValue('extras');
    const begun = Date.now();
    await expect(optionalUpstream(() => throttled(fn))).rejects.toThrow();

    expect(Date.now() - begun).toBeLessThan(3_000);
    expect(fn).not.toHaveBeenCalled();

    releases.forEach((release) => release());
    await Promise.all(blockers);
  }, 15_000);
});
