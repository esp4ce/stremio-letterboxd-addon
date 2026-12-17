import type { Metadata } from "next";
import { ADDON_CATALOG_URL, REDDIT_URL, REPO_URL, SITE_URL, pageMetadata } from "./seo";

/**
 * The two sites one Next.js app serves: Stremboxd and Unseen, each on its own address. Unseen's
 * pages live under /unseen in the app and are served from Unseen's address under short paths.
 *
 * Both addresses can be set for local work (for example `https://unseen.localhost:3000`); they
 * default to production. Read at build time: NEXT_PUBLIC_ values are inlined.
 */
export const UNSEEN_SITE_URL = new URL(process.env.NEXT_PUBLIC_UNSEEN_SITE_URL || "https://unseen.stremboxd.com").origin;
export const STREMBOXD_SITE_URL = new URL(process.env.NEXT_PUBLIC_STREMBOXD_SITE_URL || SITE_URL).origin;

/** The name the social cards of Unseen's pages give their site. */
const UNSEEN_SITE_NAME = "Unseen by Stremboxd";

/**
 * Stremboxd's social image (app/opengraph-image), until Unseen has its own (esp4ce/unseen-core#20).
 * Unseen's pages set it themselves: their own metadata replaces the one that carries it.
 */
const SHARED_SOCIAL_IMAGE = {
  url: `${SITE_URL}/opengraph-image`,
  width: 1200,
  height: 630,
  alt: "Stremboxd: Letterboxd addon for Stremio and Nuvio",
};

/** The metadata of a page of the Unseen site: canonical on Unseen's address, Unseen's name, a social image. */
export function unseenPageMetadata(page: { title: string; description: string; path: string }): Metadata {
  return pageMetadata({ ...page, siteUrl: UNSEEN_SITE_URL, siteName: UNSEEN_SITE_NAME, image: SHARED_SOCIAL_IMAGE });
}

/** Unseen's short paths on its own address, and the app pages that serve them. */
const UNSEEN_PAGES: Record<string, string> = { "/": "/unseen", "/configure": "/unseen/setup", "/faq": "/unseen/faq" };

/** Unseen's own robots.txt and sitemap, so that crawlers of Unseen's address only see Unseen's pages. */
const UNSEEN_FILES: Record<string, string> = { "/robots.txt": "/unseen/robots.txt", "/sitemap.xml": "/unseen/sitemap.xml" };

/** The app route behind one of Unseen's short paths (a page or one of its files), or null when Unseen has none. */
export function unseenPagePath(publicPath: string): string | null {
  return UNSEEN_PAGES[publicPath] ?? UNSEEN_FILES[publicPath] ?? null;
}

/** Short paths Unseen used before, kept so old links still land. */
const UNSEEN_OLD_PATHS: Record<string, string> = { "/setup": "/configure" };

/**
 * The short path on Unseen's address for an app path (`/unseen/setup` → `/configure`) or an old
 * short path (`/setup` → `/configure`); null for any other path.
 */
export function unseenPublicPath(path: string): string | null {
  const page = Object.entries(UNSEEN_PAGES).find(([, appPath]) => appPath === path);
  if (page) return page[0];
  if (UNSEEN_OLD_PATHS[path]) return UNSEEN_OLD_PATHS[path];
  return path.startsWith("/unseen/") ? path.slice("/unseen".length) : null;
}

/** An absolute link to a page of the Unseen site, for links from Stremboxd's pages. */
export const unseenUrl = (path: string) => new URL(path, UNSEEN_SITE_URL).toString();

/** An absolute link to a page of the Stremboxd site, for links from Unseen's pages. */
export const stremboxdUrl = (path: string) => new URL(path, STREMBOXD_SITE_URL).toString();

/** The site a shared page (header, footer, FAQ, offer) is shown on. */
export type Site = "stremboxd" | "unseen";

/** An absolute link to a page of either site. */
export const siteUrl = (site: Site, path: string) => (site === "unseen" ? unseenUrl(path) : stremboxdUrl(path));

export type NavId = "overview" | "supporter" | "faq";

/**
 * The main menu of both sites. Its links stay on the address they are clicked from: on Unseen's,
 * the overview, the Supporter offer and the FAQ are Unseen's own.
 */
export const SITE_NAV: readonly { id: NavId; label: string; href: string }[] = [
  { id: "overview", label: "Overview", href: "/" },
  { id: "supporter", label: "Supporter", href: "/#supporter" },
  { id: "faq", label: "FAQ", href: "/faq" },
];

/** The footer's links: Unseen's leads back to Stremboxd first. `external` ones open in a new tab. */
export function footerLinks(site: Site): { label: string; href: string; external: boolean }[] {
  const shared = [
    { href: REPO_URL, label: "GitHub", external: true },
    { href: REDDIT_URL, label: "Reddit", external: true },
    { href: ADDON_CATALOG_URL, label: "Addon catalog", external: true },
  ];
  return site === "unseen" ? [{ label: "Stremboxd", href: stremboxdUrl("/"), external: false }, ...shared] : shared;
}
