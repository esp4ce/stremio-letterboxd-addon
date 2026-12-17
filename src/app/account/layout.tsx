import type { Metadata } from "next";
import { pageMetadata } from "../../lib/seo";

export const metadata: Metadata = {
  ...pageMetadata({
    title: "Your account | Stremboxd",
    description: "Manage your Stremboxd account: linked accounts, supporter access, deletion.",
    path: "/account",
  }),
  // A page for signed-in members, not one to land on from search.
  robots: { index: false },
};

export default function AccountLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
