"use client";

import { useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";

/** Visualizador 3D (<model-viewer> do Google): leve, gira com o dedo e funciona bem no celular. */
export function ModelViewer({ src, alt }: { src: string; alt: string }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    import("@google/model-viewer").then(() => setReady(true));
  }, []);
  if (!ready) return <Skeleton className="aspect-square w-full" />;
  return (
    <div className="aspect-square w-full overflow-hidden rounded-xl bg-[radial-gradient(circle_at_50%_40%,oklch(0.28_0.06_295),oklch(0.14_0.025_285))]">
    <model-viewer
      src={src}
      alt={alt}
      camera-controls=""
      auto-rotate=""
      shadow-intensity="1"
      exposure="1.1"
      interaction-prompt="auto"
      ar=""
      style={{ width: "100%", height: "100%", background: "transparent" }}
    />
    </div>
  );
}
