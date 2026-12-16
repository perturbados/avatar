import { Check, Loader2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { STAGE_LABEL, STAGES, STYLE_INFO } from "@/lib/catalog";
import { cn } from "@/lib/utils";
import type { PublicOrder } from "./types";

export function ProgressPanel({ order }: { order: PublicOrder }) {
  const current = order.stage ? STAGES.indexOf(order.stage) : -1;
  const pct = Math.round(order.progress * 100);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{order.is_regenerating ? "Gerando de novo…" : "Seu personagem está sendo criado"}</CardTitle>
        <CardDescription>Leva cerca de 2 a 3 minutos. Pode fechar esta página: avisamos por e-mail quando ficar pronto.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-2">
          <div className="flex justify-between text-sm">
            <span>{order.stage_message ?? "Na fila da GPU"}</span>
            <span className="font-mono text-muted-foreground">{pct}%</span>
          </div>
          <Progress value={pct} />
        </div>
        <ol className="grid gap-2 sm:grid-cols-2">
          {STAGES.map((st, i) => {
            const done = i < current;
            const active = i === current;
            return (
              <li
                key={st}
                className={cn(
                  "flex items-center gap-2 text-sm",
                  done ? "text-foreground" : active ? "text-primary" : "text-muted-foreground/60",
                )}
              >
                {done ? <Check className="size-4 text-accent" /> : active ? <Loader2 className="size-4 animate-spin" /> : <span className="size-4" />}
                {STAGE_LABEL[st]}
                {active && order.stage_style && ` (${STYLE_INFO[order.stage_style].label})`}
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}
