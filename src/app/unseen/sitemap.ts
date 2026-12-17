import type { MetadataRoute } from "next";
import { UNSEEN_SITE_URL } from "../../lib/sites";

/**
 * Unseen's sitemap, served at /sitemap.xml on Unseen's own address (the proxy rewrites it here):
 * Unseen's pages only, under their short paths, as their canonical URLs write them. The setup
 * (/configure) is a flow for signed-in members, kept out of search, so it is not listed.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const page = (path: string, priority: number) => ({
    url: `${UNSEEN_SITE_URL}${path === "/" ? "" : path}`,
    lastModified: new Date(),
    changeFrequency: "monthly" as const,
    priority,
  });
  return [page("/", 1), page("/faq", 0.6)];
}
