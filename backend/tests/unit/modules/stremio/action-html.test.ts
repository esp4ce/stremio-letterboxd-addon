import { describe, it, expect } from 'vitest';
import { buildActionSuccessPage } from '../../../../src/modules/stremio/action/action-html.js';

const base = { message: 'Marked as watched', statusLine: 'Watched', stremioDeepLink: 'stremio:///detail/movie/tt1' };

describe('buildActionSuccessPage', () => {
  it('redirects after 1 second with no upsell by default', () => {
    const html = buildActionSuccessPage(base);
    expect(html).toContain('content="1;url=stremio:///detail/movie/tt1"');
    expect(html).not.toContain('Learn more');
  });

  it('renders the upsell line with a safe external link and a custom delay', () => {
    const html = buildActionSuccessPage({
      ...base,
      upsell: { text: 'Auto-log to Diary adds every film.', href: 'https://stremboxd.com/pricing' },
      redirectDelaySeconds: 3,
    });
    expect(html).toContain('content="3;url=');
    expect(html).toContain('Auto-log to Diary adds every film.');
    expect(html).toContain('href="https://stremboxd.com/pricing"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('Learn more');
  });

  it('escapes the upsell text and href', () => {
    const html = buildActionSuccessPage({
      ...base,
      upsell: { text: '<script>x</script>', href: 'https://a.test/?q="><img src=x>' },
    });
    expect(html).not.toContain('<script>x</script>');
    expect(html).not.toContain('"><img');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(html).toContain('&quot;&gt;&lt;img');
  });
});

describe('diary pages', () => {
  const deepLink = 'stremio:///detail/movie/tt1';
  const submitBase = '/action/u/diary/f/submit?imdb=tt1&tok=abc&';

  it('log page offers stars, a like control, Log and Log without rating', async () => {
    const { buildDiaryLogPage } = await import('../../../../src/modules/stremio/action/action-html.js');
    const html = buildDiaryLogPage({ filmName: 'Paris, Texas', submitBase, stremioDeepLink: deepLink });
    expect(html).toContain('Paris, Texas');
    expect(html.match(/class="star"/g)).toHaveLength(5);
    expect(html).toContain('id="like"');
    expect(html).toContain('id="log"');
    expect(html).toContain(`href="${`${submitBase}rating=none&like=0`.replace(/&/g, '&amp;')}"`);
    expect(html).toContain('Log without rating');
  });

  it('locked page explains the supporter offer', async () => {
    const { buildDiaryLockedPage } = await import('../../../../src/modules/stremio/action/action-html.js');
    const html = buildDiaryLockedPage({ pricingUrl: 'https://stremboxd.com/pricing', stremioDeepLink: deepLink });
    expect(html).toContain('Log to Diary needs a supporter subscription.');
    expect(html).toContain('href="https://stremboxd.com/pricing"');
    expect(html).toContain('Learn more');
  });

  it('duplicate page offers to log again', async () => {
    const { buildDiaryDuplicatePage } = await import('../../../../src/modules/stremio/action/action-html.js');
    const html = buildDiaryDuplicatePage({ filmName: 'Paris, Texas', logAgainUrl: '/x?again=1&tok=a', stremioDeepLink: deepLink });
    expect(html).toContain('Already in your diary today');
    expect(html).toContain('href="/x?again=1&amp;tok=a"');
    expect(html).toContain('Log again');
  });

  it('escapes the film name on every page', async () => {
    const { buildDiaryLogPage, buildDiaryDuplicatePage } = await import('../../../../src/modules/stremio/action/action-html.js');
    const evil = '<script>alert(1)</script>';
    for (const html of [
      buildDiaryLogPage({ filmName: evil, submitBase, stremioDeepLink: deepLink }),
      buildDiaryDuplicatePage({ filmName: evil, logAgainUrl: '/x', stremioDeepLink: deepLink }),
    ]) {
      expect(html).not.toContain(evil);
      expect(html).toContain('&lt;script&gt;');
    }
  });
});
