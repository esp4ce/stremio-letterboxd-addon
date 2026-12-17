import { UNSEEN_SITE_URL } from "../../../lib/sites";

// Built once at build time, like the root robots.txt.
export const dynamic = "force-static";

/**
 * Unseen's robots.txt, served at /robots.txt on Unseen's own address (the proxy rewrites it here).
 * Next.js only builds robots.txt from the app's root, so this one is a plain route.
 */
export function GET(): Response {
  const body = ["User-Agent: *", "Allow: /", "", `Sitemap: ${UNSEEN_SITE_URL}/sitemap.xml`, ""].join("\n");
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
