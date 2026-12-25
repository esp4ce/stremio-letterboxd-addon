/**
 * Unseen's own site (unseen.stremboxd.com), which Stremboxd's pages link to. It can be set for
 * local work; it defaults to production. Read at build time: NEXT_PUBLIC_ values are inlined.
 */
export const UNSEEN_SITE_URL = new URL(process.env.NEXT_PUBLIC_UNSEEN_SITE_URL || "https://unseen.stremboxd.com").origin;

/** An absolute link to a page of the Unseen site. */
export const unseenUrl = (path: string) => new URL(path, UNSEEN_SITE_URL).toString();

/** Traktboxd's own site, where a member links Trakt to their Stremboxd Account and manages it. */
export const TRAKTBOXD_SITE_URL = "https://trakt.stremboxd.com";

/** The member's own corner of the Traktboxd home: where Trakt is linked, and managed once it is. */
export const TRAKTBOXD_MEMBER_URL = `${TRAKTBOXD_SITE_URL}/#link`;

/**
 * Whether the page of the account invites a member who has not linked Trakt to link it on the
 * Traktboxd site. Off until Traktboxd opens to everyone, and turned on by hand then: until then
 * such a member reads nothing of Trakt on that page. A member who linked Trakt sees it either way.
 */
export const TRAKT_INVITATION: boolean = false;

export type ProductId = "stremboxd" | "unseen";

/** The house's two products, in the same order on both sites. Stremboxd's home is this site's. */
const PRODUCTS: readonly { id: ProductId; name: string; description: string; home: string }[] = [
  { id: "stremboxd", name: "Stremboxd", description: "Your Letterboxd in Stremio and Nuvio", home: "/" },
  { id: "unseen", name: "Unseen", description: "Hide what you've seen, Letterboxd ratings on every catalog", home: unseenUrl("/") },
];

/** The header's product switcher: the current product links to this site's home, the other to its own site. */
export function productLinks(current: ProductId) {
  return PRODUCTS.map(({ id, name, description, home }) => ({
    id,
    name,
    description,
    current: id === current,
    href: id === current ? "/" : home,
  }));
}

/** The switcher's last line: one Supporter plan covers both products, linked to this site's Supporter pane. */
export const SWITCHER_SUPPORTER = { text: "One Supporter plan covers both", label: "See Supporter", href: "/#supporter" } as const;
