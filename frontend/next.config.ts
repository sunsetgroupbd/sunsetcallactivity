import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  typescript: {
    ignoreBuildErrors: false,
  },
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  // The scorecard report moved: keep old links & bookmarks working (query string is kept)
  redirects() {
    return [
      { source: "/reports/monthly-tracker/:path*", destination: "/reports/performance/:path*", permanent: false },
      { source: "/reports/performance-collection/:path*", destination: "/reports/performance/:path*", permanent: false },
    ];
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
