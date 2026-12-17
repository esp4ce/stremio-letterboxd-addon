import type { Metadata } from "next";
import { SECTIONS } from "./data";
import { pageMetadata } from "../../lib/seo";
import { faqJsonLd } from "../../lib/faq";

export const metadata: Metadata = pageMetadata({
  title: "Stremboxd FAQ: Letterboxd Addon for Stremio & Nuvio",
  description:
    "Answers about the Letterboxd addon for Stremio and Nuvio: install, public or full access, catalogs, poster ratings, Supporter, troubleshooting and privacy.",
  path: "/faq",
});

const structuredData = faqJsonLd(SECTIONS);

export default function FAQLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      {children}
    </>
  );
}
