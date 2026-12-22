// A list whose name has no Latin letters or digits (emoji, stylised Unicode,
// CJK…) gets the slug "filmlist:<n>" instead of a name-based one (#158).
// Its LID is <n> with the list type digit (2) appended, in base 62 — the same
// value the list page exposes as its boxd.it shortlink.
const FILMLIST_SLUG_REGEX = /^filmlist:(\d+)$/;
const BASE62 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LIST_TYPE_DIGIT = 2n;

export function listIdFromSlug(slug: string): string | null {
  const match = slug.match(FILMLIST_SLUG_REGEX);
  if (!match) return null;

  let value = BigInt(match[1]!) * 10n + LIST_TYPE_DIGIT;
  let id = '';
  while (value > 0n) {
    id = BASE62[Number(value % 62n)] + id;
    value /= 62n;
  }
  return id;
}

// The link the mobile app shares: boxd.it/<LID>, sometimes inside a sentence
// and sometimes followed by a path or a query. The code is case-sensitive.
const SHORT_LINK_REGEX = /\bboxd\.it\/([0-9A-Za-z]{1,12})/;

export type ShortLink = { kind: 'list'; id: string } | { kind: 'other' };

// A short link carries the LID itself, so a list is read by ID with no page
// to fetch. Films, members, reviews… share the same links: only a code whose
// number ends with the list type digit is a list.
export function parseShortLink(input: string): ShortLink | null {
  const match = input.match(SHORT_LINK_REGEX);
  if (!match) return null;

  const id = match[1]!;
  let value = 0n;
  for (const char of id) value = value * 62n + BigInt(BASE62.indexOf(char));

  return value % 10n === LIST_TYPE_DIGIT ? { kind: 'list', id } : { kind: 'other' };
}

export const NOT_A_LIST_SHORT_LINK = 'This boxd.it link is not a list. Share the list itself to get its link.';
