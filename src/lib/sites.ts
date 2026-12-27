/**
 * Unseen's own site (unseen.stremboxd.com), which Stremboxd's pages link to. It can be set for
 * local work; it defaults to production. Read at build time: NEXT_PUBLIC_ values are inlined.
 */
export const UNSEEN_SITE_URL = new URL(process.env.NEXT_PUBLIC_UNSEEN_SITE_URL || "https://unseen.stremboxd.com").origin;

/** An absolute link to a page of the Unseen site. */
export const unseenUrl = (path: string) => new URL(path, UNSEEN_SITE_URL).toString();

/** Traktboxd's own site, where a member links Trakt to their Stremboxd Account and manages it. */
export const TRAKTBOXD_SITE_URL = new URL(process.env.NEXT_PUBLIC_TRAKTBOXD_SITE_URL || "https://trakt.stremboxd.com").origin;

/** An absolute link to a page of the Traktboxd site. */
export const traktboxdUrl = (path: string) => new URL(path, TRAKTBOXD_SITE_URL).toString();

/** The member's own page of the Traktboxd site: where Trakt is linked, and managed once it is. */
export const TRAKTBOXD_MEMBER_URL = traktboxdUrl("/configure");

/**
 * Whether the page of the account invites a member who has not linked Trakt to link it on the
 * Traktboxd site. On since Trakt let anyone link, on 2026-12-27. Off, such a member has no Trakt
 * row on that page. A member who linked Trakt sees it either way.
 */
export const TRAKT_INVITATION: boolean = true;

export type ProductId = "stremboxd" | "unseen" | "traktboxd";

/** The house's three products, in the same order on every site. Stremboxd's home is this site's. */
const PRODUCTS: readonly { id: ProductId; name: string; description: string; home: string }[] = [
  { id: "stremboxd", name: "Stremboxd", description: "Your Letterboxd in Stremio and Nuvio", home: "/" },
  { id: "unseen", name: "Unseen", description: "Hide what you've seen, Letterboxd ratings on every catalog", home: unseenUrl("/") },
  { id: "traktboxd", name: "Traktboxd", description: "Your Trakt plays, written to your Letterboxd diary", home: traktboxdUrl("/") },
];

/** The header's product switcher: the current product links to this site's home, the others to their own sites. */
export function productLinks(current: ProductId) {
  return PRODUCTS.map(({ id, name, description, home }) => ({
    id,
    name,
    description,
    current: id === current,
    href: id === current ? "/" : home,
  }));
}

/** The switcher's last line: one Supporter access covers the three products, linked to this site's Supporter pane. */
export const SWITCHER_SUPPORTER = { text: "One Supporter access covers all three", label: "See Supporter", href: "/#supporter" } as const;
