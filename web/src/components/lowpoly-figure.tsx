import { cn } from "@/lib/utils";

/**
 * Ilustração vetorial de um personagem low poly (facetas em tons diferentes), usada na landing.
 * `variant` troca as cores da roupa e do cabelo.
 */
const VARIANTS = {
  a: { hair: ["#2b1d16", "#3d2a1f", "#1f1510"], top: ["#3f7a5a", "#4d9169", "#356a4d"], bottom: ["#2f4f8a", "#3b60a3", "#284378"], bg: "oklch(0.32 0.08 160)" },
  b: { hair: ["#c2410c", "#ea580c", "#9a3412"], top: ["#1f2937", "#374151", "#111827"], bottom: ["#6b7280", "#7c8593", "#555c66"], bg: "oklch(0.32 0.08 295)" },
  c: { hair: ["#111111", "#262626", "#0a0a0a"], top: ["#d6c7a1", "#e6d9b8", "#c2b28a"], bottom: ["#5b6b3c", "#6c7f48", "#4b5832"], bg: "oklch(0.32 0.08 40)" },
} as const;

const SKIN = ["#e8b48f", "#f1c3a1", "#d9a07b"];

export function LowPolyFigure({ variant = "a", className }: { variant?: keyof typeof VARIANTS; className?: string }) {
  const v = VARIANTS[variant];
  return (
    <svg viewBox="0 0 120 200" className={cn(className)} aria-hidden>
      <ellipse cx="60" cy="190" rx="34" ry="6" fill={v.bg} />
      {/* pernas */}
      <polygon points="44,118 60,118 58,178 46,178" fill={v.bottom[0]} />
      <polygon points="60,118 76,118 74,178 62,178" fill={v.bottom[1]} />
      <polygon points="44,118 52,118 46,178" fill={v.bottom[2]} />
      {/* sapatos */}
      <polygon points="42,178 58,178 60,188 40,188" fill="#f4f4f5" />
      <polygon points="62,178 78,178 80,188 60,188" fill="#e4e4e7" />
      {/* braços */}
      <polygon points="34,66 44,64 40,112 30,108" fill={v.top[2]} />
      <polygon points="86,66 76,64 80,112 90,108" fill={v.top[0]} />
      <polygon points="30,108 40,112 38,122 28,118" fill={SKIN[2]} />
      <polygon points="90,108 80,112 82,122 92,118" fill={SKIN[0]} />
      {/* tronco */}
      <polygon points="42,62 60,58 60,120 44,120" fill={v.top[0]} />
      <polygon points="60,58 78,62 76,120 60,120" fill={v.top[1]} />
      <polygon points="42,62 60,58 52,76" fill={v.top[2]} />
      <polygon points="60,58 78,62 68,76" fill={v.top[0]} />
      {/* pescoço */}
      <polygon points="54,50 66,50 64,60 56,60" fill={SKIN[2]} />
      {/* cabeça */}
      <polygon points="44,26 60,18 60,52 48,46" fill={SKIN[0]} />
      <polygon points="60,18 76,26 72,46 60,52" fill={SKIN[1]} />
      <polygon points="44,26 48,46 42,38" fill={SKIN[2]} />
      <polygon points="76,26 78,38 72,46" fill={SKIN[2]} />
      {/* olhos e boca */}
      <polygon points="50,32 55,31 55,35 50,35" fill="#1c1917" />
      <polygon points="65,31 70,32 70,35 65,35" fill="#1c1917" />
      <polygon points="54,42 66,42 60,45" fill="#b4534b" />
      {/* cabelo */}
      <polygon points="40,24 60,10 60,22 44,30" fill={v.hair[0]} />
      <polygon points="60,10 80,24 76,30 60,22" fill={v.hair[1]} />
      <polygon points="40,24 44,30 40,40" fill={v.hair[2]} />
      <polygon points="80,24 80,40 76,30" fill={v.hair[2]} />
    </svg>
  );
}
