import type { MetadataRoute } from "next";

/** Atalho na tela inicial do celular (Android/Chrome). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Retro Avatar",
    short_name: "Retro Avatar",
    description: "Vire um personagem de PS2 a partir de uma foto.",
    start_url: "/",
    display: "standalone",
    background_color: "#0d0b1a",
    theme_color: "#0d0b1a",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
