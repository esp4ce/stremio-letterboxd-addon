import type { Metadata } from "next";
import { UNSEEN_SECTIONS } from "./data";
import { faqJsonLd } from "../../../lib/faq";
import { unseenPageMetadata } from "../../../lib/sites";

export const metadata: Metadata = unseenPageMetadata({
  title: "Unseen FAQ: Hide What You Have Seen in Stremio",
  description:
    "Answers about Unseen by Stremboxd: what counts as seen, the free allowance, Supporter, Paused Filtering, Nuvio, Restore, and what is stored.",
  path: "/faq",
});

const structuredData = faqJsonLd(UNSEEN_SECTIONS);

/** Unseen's FAQ, at /faq on Unseen's address: the same page as Stremboxd's, with Unseen's questions. */
export default function UnseenFAQLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }} />
      {children}
    </>
  );
}
