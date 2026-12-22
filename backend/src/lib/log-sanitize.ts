/** Hashed user id of authenticated routes: pseudonymous, and needed for support. */
const HASHED_ID = /^[0-9a-f]{32}$/;

/** The Unseen poster route (modules/unseen/unseen-poster.routes.ts). */
const UNSEEN_POSTER_PATH = '/unseen/poster';

/**
 * Long opaque segment: the encoded preferences blob of a stateless install URL. Clients
 * may send it padded (`=`, or `%3D` once percent-encoded) or in the plain base64 alphabet
 * (`+`), which decodeConfig accepts as well.
 */
const ENCODED_SEGMENT = /^[A-Za-z0-9_+-]{32,}(?:=|%3D){0,2}$/i;

/**
 * The same segment followed by its signature (lib/config-admission.ts), or by anything sent in
 * its place. Only where an install URL carries it, first in the path: further on, a catalog's
 * file name may be as long and must stay readable.
 */
const SIGNED_SEGMENT = /^[A-Za-z0-9_+-]{32,}(?:=|%3D){0,2}\./i;

/**
 * Replace the encoded preferences segment of a request path with a placeholder.
 *
 * That segment decodes to the member handle and the chosen list ids, so it is personal
 * data and must not be logged. The rest of the path is kept: catalog id, pagination and
 * hashed user id are what make a request line diagnosable.
 */
export function sanitizeUrlForLog(url: string): string {
  const queryStart = url.indexOf('?');
  const path = queryStart === -1 ? url : url.slice(0, queryStart);
  // An Unseen poster's query tells which film some client shows as seen: never logged.
  const query = queryStart === -1 || path === UNSEEN_POSTER_PATH ? '' : url.slice(queryStart);

  const sanitized = path
    .split('/')
    // The path starts with a slash: its first segment is at index 1.
    .map((segment, index) =>
      (!HASHED_ID.test(segment) && ENCODED_SEGMENT.test(segment)) || (index === 1 && SIGNED_SEGMENT.test(segment))
        ? '[encoded]'
        : segment,
    )
    .join('/');

  return `${sanitized}${query}`;
}
