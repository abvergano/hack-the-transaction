import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Niente badge di sviluppo sul proiettore: errori di compilazione e runtime restano visibili.
  devIndicators: false,
  cacheComponents: true,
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
