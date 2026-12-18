import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["192.168.0.*"],
  async redirects() {
    return [
      { source: "/pricing", destination: "/#supporter", permanent: true },
      // The account page became the Accounts tab of the settings (esp4ce/unseen-core#48).
      { source: "/account", destination: "/configure?section=accounts", permanent: true },
    ];
  },
};

export default nextConfig;
