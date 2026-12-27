import type { NextConfig } from "next";

/**
 * Sent with every page. The account, settings and dashboard pages act on a signed-in member with
 * one click, so no other site may show them in a frame (`frame-ancestors`, and `X-Frame-Options`
 * for browsers that predate it). The policy stops there on purpose: it does not list script
 * sources, which the human check, analytics and the checkout overlay load from other hosts.
 */
const securityHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  allowedDevOrigins: ["192.168.0.*"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  async redirects() {
    return [
      { source: "/pricing", destination: "/#supporter", permanent: true },
      // The account page became the Accounts tab of the settings (esp4ce/unseen-core#48).
      { source: "/account", destination: "/configure?section=accounts", permanent: true },
    ];
  },
};

export default nextConfig;
