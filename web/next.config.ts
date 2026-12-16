import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Gera .next/standalone/server.js: front-end e API no mesmo processo e na mesma porta,
  // empacotado para o Square Cloud por scripts/package-squarecloud.sh.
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
