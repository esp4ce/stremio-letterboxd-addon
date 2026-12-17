import type { Metadata } from "next";
import SiteHeader from "../components/SiteHeader";
import Footer from "../components/Footer";
import { UnseenIntro } from "./UnseenIntro";
import { pageMetadata } from "../../lib/seo";
import { UNSEEN_SITE_URL, stremboxdUrl } from "../../lib/sites";

export const metadata: Metadata = pageMetadata({
  title: "Unseen by Stremboxd | Hide what you have seen in Stremio",
  description: "Link Stremio to hide what you have already seen, in every catalog of every addon.",
  path: "/",
  siteUrl: UNSEEN_SITE_URL,
});

/**
 * Unseen's home, at / on Unseen's address: the pitch and the way into the setup (/configure).
 * The sales page (esp4ce/unseen-core#20) takes this place.
 */
export default function UnseenHome() {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader site="unseen" />
      <main id="main" className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col justify-center px-4 sm:px-6 lg:px-8">
        <UnseenIntro>
          <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:gap-3">
            <a href="/configure" className="btn btn-primary w-full sm:w-auto">
              Link Stremio — free
            </a>
            <a href={stremboxdUrl("/#supporter")} className="link-quiet py-2 text-sm">
              See what Supporter adds
            </a>
          </div>
        </UnseenIntro>
      </main>
      <Footer site="unseen" />
    </div>
  );
}
