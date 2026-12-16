import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Gera .next/standalone/server.js: front-end e API no mesmo processo e na mesma porta,
  // pronto para um container único (ver Dockerfile).
  output: "standalone",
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
