/**
 * Unseen's own site (unseen.stremboxd.com), which Stremboxd's pages link to. It can be set for
 * local work; it defaults to production. Read at build time: NEXT_PUBLIC_ values are inlined.
 */
export const UNSEEN_SITE_URL = new URL(process.env.NEXT_PUBLIC_UNSEEN_SITE_URL || "https://unseen.stremboxd.com").origin;

/** An absolute link to a page of the Unseen site. */
export const unseenUrl = (path: string) => new URL(path, UNSEEN_SITE_URL).toString();
