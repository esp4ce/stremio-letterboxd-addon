import type { FastifyReply } from 'fastify';

// ─── Low-level response helper ────────────────────────────────────────────────

export function sendHtml(reply: FastifyReply, html: string, statusCode = 200): FastifyReply {
  return reply
    .status(statusCode)
    .header('Content-Type', 'text/html; charset=utf-8')
    .header(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
    )
    .header('X-Content-Type-Options', 'nosniff')
    .send(html);
}

// ─── Shared layout primitives ─────────────────────────────────────────────────

const BASE_BODY_STYLE =
  'font-family: system-ui, -apple-system, sans-serif; background: #18181b; color: #fafafa; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0;';

const AUTO_REDIRECT_SCRIPT = (url: string, delayMs = 800) => `
<script>
  setTimeout(function() {
    window.location.href = "${url}";
  }, ${delayMs});
</script>`;

// ─── Generic error page ───────────────────────────────────────────────────────

export function buildErrorPage(title: string, message?: string): string {
  return `
    <html>
      <head><title>Error</title></head>
      <body style="${BASE_BODY_STYLE}">
        <div style="text-align: center;">
          <h1 style="color: #ef4444;">${title}</h1>
          ${message ? `<p style="color: #a1a1aa;">${message}</p>` : ''}
        </div>
      </body>
    </html>
  `;
}

// ─── Action success page (watched / liked / watchlist) ────────────────────────

export interface ActionSuccessOptions {
  message: string;
  statusLine?: string;
  stremioDeepLink: string | null;
  /** Optional grey line under the status, with an external "Learn more" link. */
  upsell?: { text: string; href: string };
  /** Delay of the meta refresh back to Stremio; longer when there is something to read. */
  redirectDelaySeconds?: number;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildActionSuccessPage({
  message,
  statusLine,
  stremioDeepLink,
  upsell,
  redirectDelaySeconds = 1,
}: ActionSuccessOptions): string {
  const redirectMeta = stremioDeepLink
    ? `<meta http-equiv="refresh" content="${redirectDelaySeconds};url=${stremioDeepLink}">`
    : '';
  const clickLink = stremioDeepLink
    ? `<p style="margin-top: 1.5rem;">
         <a href="${stremioDeepLink}" style="color: #71717a; font-size: 0.75rem; text-decoration: none;">
           Click here if not redirected
         </a>
       </p>`
    : '';
  const statusEl = statusLine
    ? `<p style="color: #52525b; font-size: 0.75rem; margin-top: 1.5rem;">${statusLine}</p>`
    : '';
  const upsellEl = upsell
    ? `<p style="color: #52525b; font-size: 0.75rem; margin-top: 0.75rem;">${escapeHtml(upsell.text)}
         <a href="${escapeHtml(upsell.href)}" target="_blank" rel="noopener noreferrer" style="color: #71717a; text-decoration: underline;">Learn more</a>
       </p>`
    : '';

  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="UTF-8">
        <title>${message}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1">
        ${redirectMeta}
      </head>
      <body style="${BASE_BODY_STYLE}">
        <div style="text-align: center; padding: 2rem;">
          <p style="font-size: 2rem; margin: 0 0 1rem 0; color: #22c55e;">&#10003;</p>
          <h1 style="color: #fafafa; margin: 0 0 0.5rem 0; font-size: 1.25rem; font-weight: 500;">${message}</h1>
          <p style="color: #71717a; margin: 0; font-size: 0.875rem;">Returning to Stremio...</p>
          ${statusEl}${upsellEl}
          ${clickLink}
        </div>
      </body>
      ${stremioDeepLink
        ? AUTO_REDIRECT_SCRIPT(stremioDeepLink, redirectDelaySeconds === 1 ? undefined : redirectDelaySeconds * 1000)
        : ''}
    </html>
  `;
}

// ─── Star picker shared by the rating and diary pages ─────────────────────────

const STAR_STYLE = `
          .stars { display: inline-flex; gap: 0.25rem; cursor: pointer; padding: 0.5rem 0; }
          .star {
            font-size: 2.75rem;
            position: relative;
            -webkit-user-select: none;
            user-select: none;
            line-height: 1;
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
            background-clip: text;
            background: #3f3f46;
            transition: transform 0.15s;
          }`;

const STARS = `
          <div class="stars" id="stars">
            <span class="star" data-r="1">&#9733;</span>
            <span class="star" data-r="2">&#9733;</span>
            <span class="star" data-r="3">&#9733;</span>
            <span class="star" data-r="4">&#9733;</span>
            <span class="star" data-r="5">&#9733;</span>
          </div>`;

/** A JS string literal that is safe inside an inline <script>. */
function jsString(value: string): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

/**
 * Half-star picker. `setup` runs once with `current` and `render` in scope;
 * `onPick` runs on click with the picked `rating` in scope.
 */
function starPickerScript({ current, setup = '', onPick }: { current: number; setup?: string; onPick: string }): string {
  return `
      <script>
        (function() {
          var stars = document.querySelectorAll('.star');
          var current = ${current};

          function fillStar(star, pct, color) {
            var c = color || '#f59e0b';
            if (pct >= 100) {
              star.style.background = c;
            } else if (pct <= 0) {
              star.style.background = '#3f3f46';
            } else {
              star.style.background = 'linear-gradient(90deg, ' + c + ' ' + pct + '%, #3f3f46 ' + pct + '%)';
            }
            star.style.webkitBackgroundClip = 'text';
            star.style.webkitTextFillColor = 'transparent';
            star.style.backgroundClip = 'text';
          }

          function render(rating, color) {
            stars.forEach(function(s) {
              var r = parseInt(s.getAttribute('data-r'));
              var pct;
              if (rating >= r) { pct = 100; }
              else if (rating >= r - 0.5) { pct = 50; }
              else { pct = 0; }
              fillStar(s, pct, color);
              s.style.transform = rating > 0 && r <= Math.ceil(rating) ? 'scale(1.1)' : 'scale(1)';
            });
          }

          function getRating(star, e) {
            var rect = star.getBoundingClientRect();
            var isLeft = (e.clientX - rect.left) < (rect.width / 2);
            var r = parseInt(star.getAttribute('data-r'));
            return isLeft ? r - 0.5 : r;
          }

          ${setup}

          render(current, '#f59e0b');

          stars.forEach(function(s) {
            s.addEventListener('mousemove', function(e) {
              render(getRating(s, e), '#fbbf24');
            });
            s.addEventListener('click', function(e) {
              var rating = getRating(s, e);
              ${onPick}
            });
          });

          document.getElementById('stars').addEventListener('mouseleave', function() {
            render(current, '#f59e0b');
          });
        })();
      </script>`;
}

function backToStremio(stremioDeepLink: string | null): string {
  return stremioDeepLink
    ? `<p style="margin-top: 2rem;">
         <a href="${escapeHtml(stremioDeepLink)}" class="back"
            style="color: #71717a; font-size: 0.875rem; text-decoration: none; transition: color 0.15s;">
           Back to Stremio
         </a>
       </p>`
    : '';
}

function page(title: string, body: string, extraStyle = '', script = ''): string {
  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="UTF-8">
        <title>${title}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <style>
          ${extraStyle}
          a.back:hover { color: #fafafa !important; }
        </style>
      </head>
      <body style="font-family: system-ui, -apple-system, sans-serif; background: #18181b; color: #fafafa; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 1rem;">
        <div style="text-align: center; max-width: 420px; width: 100%;">
          ${body}
        </div>
      </body>
      ${script}
    </html>
  `;
}

// ─── Rating selection UI page ─────────────────────────────────────────────────

export interface RatingPageOptions {
  safeFilmName: string;
  submitBase: string;
  currentRating: number | null;
  stremioDeepLink: string | null;
}

export function buildRatingPage({ safeFilmName, submitBase, currentRating, stremioDeepLink }: RatingPageOptions): string {
  const removeButton = currentRating
    ? `<div style="margin-top: 1.5rem; padding-top: 1.5rem; border-top: 1px solid #3f3f46;">
         <a href="${submitBase}remove" class="remove"
            style="display: inline-block; padding: 0.5rem 1rem;
                   background: transparent; color: #a1a1aa;
                   border-radius: 0.375rem; text-decoration: none; font-size: 0.875rem;
                   border: 1px solid #3f3f46; transition: all 0.15s;">
           Remove rating
         </a>
       </div>`
    : '';

  return page(
    `Rate ${safeFilmName}`,
    `<h1 style="margin: 0 0 0.75rem 0; font-size: 1.25rem; font-weight: 500; color: #fafafa;">Rate <em>${safeFilmName}</em></h1>
          ${STARS}
          ${removeButton}
          ${backToStremio(stremioDeepLink)}`,
    `${STAR_STYLE}
          .remove:hover { color: #fafafa !important; border-color: #71717a !important; }`,
    starPickerScript({
      current: currentRating ?? 0,
      setup: `var base = ${jsString(submitBase)};`,
      onPick: 'window.location.href = base + rating;',
    }),
  );
}

// ─── Diary pages ──────────────────────────────────────────────────────────────

const BUTTON_STYLE =
  'display: inline-block; padding: 0.5rem 1.25rem; border-radius: 0.375rem; font-size: 0.875rem; cursor: pointer; text-decoration: none; transition: all 0.15s;';
const PRIMARY_BUTTON_STYLE = `${BUTTON_STYLE} background: #fafafa; color: #18181b; border: 1px solid #fafafa;`;
const SECONDARY_BUTTON_STYLE = `${BUTTON_STYLE} background: transparent; color: #a1a1aa; border: 1px solid #3f3f46;`;

export interface DiaryLogPageOptions {
  filmName: string;
  /** Submit URL ending with `?` or `&`; the page appends `rating=…&like=…`. */
  submitBase: string;
  stremioDeepLink: string | null;
}

export function buildDiaryLogPage({ filmName, submitBase, stremioDeepLink }: DiaryLogPageOptions): string {
  const safeFilmName = escapeHtml(filmName);
  return page(
    `Log ${safeFilmName}`,
    `<h1 style="margin: 0 0 0.25rem 0; font-size: 1.25rem; font-weight: 500; color: #fafafa;">Log <em>${safeFilmName}</em></h1>
          <p style="color: #71717a; margin: 0 0 0.75rem 0; font-size: 0.875rem;">Added to your diary, dated today</p>
          ${STARS}
          <div style="margin-top: 1rem; display: flex; gap: 0.75rem; justify-content: center;">
            <button id="like" type="button" style="${SECONDARY_BUTTON_STYLE}">&#9825; Like</button>
            <button id="log" type="button" style="${PRIMARY_BUTTON_STYLE}">Log</button>
          </div>
          <p style="margin-top: 1.25rem;">
            <a href="${escapeHtml(`${submitBase}rating=none&like=0`)}" class="back"
               style="color: #a1a1aa; font-size: 0.875rem; text-decoration: underline;">Log without rating</a>
          </p>
          ${backToStremio(stremioDeepLink)}`,
    STAR_STYLE,
    starPickerScript({
      current: 0,
      setup: `
          var base = ${jsString(submitBase)};
          var liked = false;
          var likeButton = document.getElementById('like');
          likeButton.addEventListener('click', function() {
            liked = !liked;
            likeButton.innerHTML = liked ? '&#9829; Liked' : '&#9825; Like';
            likeButton.style.color = liked ? '#fafafa' : '#a1a1aa';
            likeButton.style.borderColor = liked ? '#71717a' : '#3f3f46';
          });
          document.getElementById('log').addEventListener('click', function() {
            this.disabled = true;
            window.location.href = base + 'rating=' + (current > 0 ? current : 'none') + '&like=' + (liked ? 1 : 0);
          });`,
      onPick: "current = rating; render(current, '#f59e0b');",
    }),
  );
}

export interface DiaryLockedPageOptions {
  pricingUrl: string;
  stremioDeepLink: string | null;
}

export function buildDiaryLockedPage({ pricingUrl, stremioDeepLink }: DiaryLockedPageOptions): string {
  return page(
    'Supporter feature',
    `<h1 style="margin: 0 0 0.5rem 0; font-size: 1.25rem; font-weight: 500; color: #fafafa;">Supporter feature</h1>
          <p style="color: #a1a1aa; margin: 0 0 1.25rem 0; font-size: 0.875rem;">Log to Diary needs a supporter subscription.</p>
          <a href="${escapeHtml(pricingUrl)}" target="_blank" rel="noopener noreferrer" style="${PRIMARY_BUTTON_STYLE}">Learn more</a>
          ${backToStremio(stremioDeepLink)}`,
  );
}

export interface DiaryDuplicatePageOptions {
  filmName: string;
  logAgainUrl: string;
  stremioDeepLink: string | null;
}

export function buildDiaryDuplicatePage({ filmName, logAgainUrl, stremioDeepLink }: DiaryDuplicatePageOptions): string {
  return page(
    'Already in your diary today',
    `<h1 style="margin: 0 0 0.5rem 0; font-size: 1.25rem; font-weight: 500; color: #fafafa;">Already in your diary today</h1>
          <p style="color: #a1a1aa; margin: 0 0 1.25rem 0; font-size: 0.875rem;"><em>${escapeHtml(filmName)}</em> is already logged for today. Logging it again adds a second entry, as a rewatch.</p>
          <a href="${escapeHtml(logAgainUrl)}" style="${SECONDARY_BUTTON_STYLE}">Log again</a>
          ${backToStremio(stremioDeepLink)}`,
  );
}

/** What the member can do next: open a page, or retry the one they are on. */
export type NoticeAction = { label: string; href: string } | { label: string; reload: true };

/** A calm notice in the same look as the other action pages, for problems that are not the member's fault. */
export function buildNoticePage(title: string, message: string, action: NoticeAction): string {
  const button =
    'href' in action
      ? `<a href="${escapeHtml(action.href)}" style="${PRIMARY_BUTTON_STYLE}">${escapeHtml(action.label)}</a>`
      : `<button type="button" onclick="location.reload()" style="${PRIMARY_BUTTON_STYLE}">${escapeHtml(action.label)}</button>`;
  return page(
    escapeHtml(title),
    `<h1 style="margin: 0 0 0.5rem 0; font-size: 1.25rem; font-weight: 500; color: #fafafa;">${escapeHtml(title)}</h1>
          <p style="color: #a1a1aa; margin: 0 0 1.25rem 0; font-size: 0.875rem;">${escapeHtml(message)}</p>
          ${button}`,
  );
}

// ─── Redirect page ────────────────────────────────────────────────────────────

/** Where Stremio's Configure button lands. */
export const CONFIGURE_PAGE_URL = 'https://stremboxd.com/configure';

/**
 * A 200 page that sends the visitor on to `url`. Used where a plain 3xx is refused:
 * Stremio's catalog publisher fetches an addon's /configure and accepts only a 200,
 * and it also rejects the addon (error 9903) when the body contains `http-equiv=`,
 * so the redirect is done with an inline script, never a meta refresh.
 */
export function buildRedirectPage(url: string): string {
  const safeUrl = escapeHtml(url);
  // JSON-encode for the script, and escape `<`, `>` and `&` so the value cannot close the tag.
  const scriptUrl = JSON.stringify(url)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8">
    <title>Stremboxd</title>
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <script>location.replace(${scriptUrl});</script>
  </head>
  <body style="${BASE_BODY_STYLE}">
    <a href="${safeUrl}" style="color: #a1a1aa; font-size: 0.875rem;">Continue to Stremboxd</a>
  </body>
</html>`;
}
