import { genreNameToCode } from '../../letterboxd/letterboxd.client.js';
import { SORT_LABEL_TO_API } from '../stremio.service.js';
import type { StremioMeta } from '../catalog.service.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ParsedCombinedFilter {
  skip: number;
  includeGenre?: string[];
  decade?: number;
  sort?: string;
  isShuffle: boolean;
  isNotWatched: boolean;
  isReleasedOnly: boolean;
}

// ─── Extra params parser ──────────────────────────────────────────────────────

/**
 * The extra segment of a catalog address as the client wrote it, still encoded: the last segment
 * of the path, without `.json`. The route's own `extra` param is already decoded, which loses
 * what told a `&` or a `%` the member typed from one that separates or encodes.
 */
export function extraSegmentOf(url: string): string | undefined {
  const path = url.split('?', 1)[0]!;
  const segment = path.slice(path.lastIndexOf('/') + 1);
  return segment.endsWith('.json') ? segment.slice(0, -'.json'.length) : undefined;
}

/** A value decoded once; one that is not valid encoding is kept as it came. */
function decodeOnce(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** A value whose every `%` is an encoded `%` followed by two hex digits: `the%2520thing`. */
const ENCODED_TWICE = /^(?:[^%]|%25[0-9A-Fa-f]{2})*%25[0-9A-Fa-f]{2}(?:[^%]|%25[0-9A-Fa-f]{2})*$/;

/**
 * A value as the member typed it. Some clients encode a value twice, and were read all along:
 * a value that can only be read as encoded twice is decoded twice. Any other is decoded once,
 * which keeps a `%` the member typed. Left ambiguous, and read as encoded twice: a typed `%`
 * followed by two hex digits in a value with nothing else to encode (`50%ab`).
 */
function decodeValue(value: string): string {
  const once = decodeOnce(value);
  return ENCODED_TWICE.test(value) ? decodeOnce(once) : once;
}

/**
 * Parse Stremio extra params like "skip=20" or "genre=Action", from the segment as the client
 * wrote it (see extraSegmentOf): split first, then each value decoded (see decodeValue). A client
 * that encoded the whole segment, separators included, is read after one decoding of the whole.
 */
export function parseExtra(extra?: string): Record<string, string> {
  if (!extra) return {};
  const wholeEncoded = !extra.includes('=');
  const params: Record<string, string> = {};
  for (const part of (wholeEncoded ? decodeOnce(extra) : extra).split('&')) {
    const separator = part.indexOf('=');
    if (separator <= 0) continue;
    const value = part.slice(separator + 1);
    params[part.slice(0, separator)] = wholeEncoded ? value : decodeValue(value);
  }
  return params;
}

// ─── Combined filter parser ───────────────────────────────────────────────────

/**
 * Parse the combined "genre" extra param which carries sort, genre, and decade signals.
 */
export function parseCombinedFilter(extra?: string): ParsedCombinedFilter {
  const params = parseExtra(extra);
  const skip = params['skip'] ? parseInt(params['skip'], 10) : 0;
  const label = params['genre'];

  if (!label) return { skip, isShuffle: false, isNotWatched: false, isReleasedOnly: false };

  // Sort detection
  if (label === 'Shuffle') return { skip, isShuffle: true, isNotWatched: false, isReleasedOnly: false };
  if (label === 'Not Watched') return { skip, isShuffle: false, isNotWatched: true, isReleasedOnly: false };
  if (label === 'Released Only') return { skip, isShuffle: false, isNotWatched: false, isReleasedOnly: true };
  if (SORT_LABEL_TO_API[label])
    return { skip, sort: SORT_LABEL_TO_API[label], isShuffle: false, isNotWatched: false, isReleasedOnly: false };

  // Decade detection: "1990s" → 1990
  const decadeMatch = label.match(/^(\d{4})s$/);
  if (decadeMatch)
    return { skip, decade: parseInt(decadeMatch[1]!, 10), isShuffle: false, isNotWatched: false, isReleasedOnly: false };

  // Genre detection: "Comedy" → ['7I']
  const code = genreNameToCode(label);
  if (code)
    return { skip, includeGenre: [code], isShuffle: false, isNotWatched: false, isReleasedOnly: false };

  return { skip, isShuffle: false, isNotWatched: false, isReleasedOnly: false };
}

// ─── Shuffle ──────────────────────────────────────────────────────────────────

/**
 * Fisher-Yates shuffle for server-side randomization.
 * Used for endpoints that don't support sort=Shuffle natively (e.g. /films).
 */
export function shuffleArray<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

// ─── Unreleased film filter ───────────────────────────────────────────────────

export function filterUnreleasedFilms(metas: StremioMeta[], hideUnreleased: boolean): StremioMeta[] {
  if (!hideUnreleased) return metas;
  const currentYear = new Date().getFullYear();
  return metas.filter((m) => m.year !== undefined && m.year <= currentYear);
}

/**
 * Filter unreleased films on the FULL catalog, then slice the requested page.
 *
 * Order matters: filtering after the slice returns pages shorter than `pageSize`,
 * which drifts the pagination of clients that add up the item counts they receive
 * (duplicate or missing items at the top of the catalog).
 */
export function sliceReleased(
  fullMetas: StremioMeta[],
  skip: number,
  pageSize: number,
  hideUnreleased: boolean,
): StremioMeta[] {
  return filterUnreleasedFilms(fullMetas, hideUnreleased).slice(skip, skip + pageSize);
}
