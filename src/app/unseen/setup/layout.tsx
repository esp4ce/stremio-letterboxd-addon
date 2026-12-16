import type { Metadata } from "next";
import { pageMetadata } from "../../../lib/seo";

export const metadata: Metadata = {
  ...pageMetadata({
    title: "Set up Unseen | Stremboxd",
    description: "Link Stremio to hide what you have already seen, in every catalog of every addon.",
    path: "/unseen/setup",
  }),
  // A step-by-step flow for signed-in members, not a page to land on from search.
  robots: { index: false },
};

export default function UnseenSetupLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
