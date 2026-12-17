import type { Metadata } from "next";
import HomeShell from "../HomeShell";
import { unseenPageMetadata } from "../../lib/sites";

export const metadata: Metadata = unseenPageMetadata({
  title: "Unseen by Stremboxd | Hide what you have seen in Stremio",
  description: "Link Stremio to hide what you have already seen, in every catalog of every addon.",
  path: "/",
});

/**
 * Unseen's home, at / on Unseen's address: built as Stremboxd's, with Unseen's pitch, the way into
 * its setup (/configure) and the same Supporter offer (/#supporter). The sales page
 * (esp4ce/unseen-core#20) takes the pitch's place.
 */
export default function UnseenHome() {
  return <HomeShell site="unseen" />;
}
