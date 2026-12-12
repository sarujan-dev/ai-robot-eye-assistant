import type { NextConfig } from "next";

// STATIC_EXPORT=1 builds the app as plain files (out-build/), so the laptop can serve it over HTTPS together with
// the backend. The app uses no cache-component features, so turning them off there changes no behaviour.
const staticExport = process.env.STATIC_EXPORT === "1";

const nextConfig: NextConfig = {
  ...(staticExport ? { output: "export" as const, distDir: "out-build" } : { cacheComponents: true, partialPrefetching: true }),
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
