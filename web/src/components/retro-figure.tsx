import type { Style } from "@/lib/catalog";
import { cn } from "@/lib/utils";

/**
 * Ilustração vetorial do "mesmo personagem" em cada geração, usada na landing.
 * PS1 = blocos grandes e serrilhados; PS2 = formas mais redondas; Xbox 360 = gradientes e brilho.
 */
export function RetroFigure({ style, className }: { style: Style; className?: string }) {
  if (style === "ps1") {
    return (
      <svg viewBox="0 0 24 40" className={cn("pixelated", className)} shapeRendering="crispEdges" aria-hidden>
        <rect x="0" y="34" width="24" height="6" fill="oklch(0.3 0.08 295)" />
        <rect x="8" y="3" width="8" height="8" fill="#e0ac80" />
        <rect x="8" y="3" width="8" height="2" fill="#3a2418" />
        <rect x="9" y="6" width="2" height="1" fill="#111" />
        <rect x="13" y="6" width="2" height="1" fill="#111" />
        <rect x="6" y="11" width="12" height="11" fill="#c8283c" />
        <rect x="3" y="11" width="3" height="10" fill="#e0ac80" />
        <rect x="18" y="11" width="3" height="10" fill="#e0ac80" />
        <rect x="7" y="22" width="4" height="12" fill="#28326e" />
        <rect x="13" y="22" width="4" height="12" fill="#28326e" />
      </svg>
    );
  }
  if (style === "ps2") {
    return (
      <svg viewBox="0 0 48 80" className={className} aria-hidden>
        <ellipse cx="24" cy="74" rx="16" ry="3" fill="oklch(0.3 0.08 240)" />
        <rect x="17" y="6" width="14" height="16" rx="6" fill="#e6b48c" />
        <path d="M16 12 q8 -10 16 0 v-3 q-8 -8 -16 0z" fill="#3a2418" />
        <circle cx="21" cy="14" r="1.2" fill="#111" />
        <circle cx="27" cy="14" r="1.2" fill="#111" />
        <rect x="13" y="23" width="22" height="22" rx="5" fill="#3c96d2" />
        <rect x="7" y="24" width="6" height="20" rx="3" fill="#e6b48c" />
        <rect x="35" y="24" width="6" height="20" rx="3" fill="#e6b48c" />
        <rect x="15" y="44" width="8" height="28" rx="3" fill="#32323c" />
        <rect x="25" y="44" width="8" height="28" rx="3" fill="#32323c" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 48 80" className={className} aria-hidden>
      <defs>
        <linearGradient id="x-shirt" x1="0" x2="1">
          <stop offset="0" stopColor="#4f8f26" />
          <stop offset="0.5" stopColor="#8fd14a" />
          <stop offset="1" stopColor="#3e7420" />
        </linearGradient>
        <radialGradient id="x-skin" cx="0.4" cy="0.35" r="0.8">
          <stop offset="0" stopColor="#f6d2b0" />
          <stop offset="1" stopColor="#c99470" />
        </radialGradient>
        <linearGradient id="x-pants" x1="0" x2="1">
          <stop offset="0" stopColor="#1e2328" />
          <stop offset="0.5" stopColor="#3a434c" />
          <stop offset="1" stopColor="#1e2328" />
        </linearGradient>
      </defs>
      <ellipse cx="24" cy="75" rx="17" ry="3" fill="oklch(0.35 0.1 140 / 0.6)" />
      <ellipse cx="24" cy="14" rx="7.5" ry="9" fill="url(#x-skin)" />
      <path d="M16.5 12 q7.5 -12 15 0 q-2 -4 -7.5 -4.5 q-5.5 .5 -7.5 4.5z" fill="#2a1a10" />
      <ellipse cx="21" cy="14.5" rx="1" ry="1.3" fill="#111" />
      <ellipse cx="27" cy="14.5" rx="1" ry="1.3" fill="#111" />
      <path d="M12 26 q12 -6 24 0 l-1 20 h-22z" fill="url(#x-shirt)" />
      <path d="M12 26 q-5 1 -5 6 l1 13 h5z" fill="url(#x-skin)" />
      <path d="M36 26 q5 1 5 6 l-1 13 h-5z" fill="url(#x-skin)" />
      <path d="M14 45 h9 l-1 28 h-6z" fill="url(#x-pants)" />
      <path d="M25 45 h9 l-2 28 h-6z" fill="url(#x-pants)" />
    </svg>
  );
}
