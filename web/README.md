# Retro Avatar: aplicação web

Front-end e API no mesmo processo (Next.js App Router). Veja o [README da raiz](../README.md).

- `src/app/`: páginas (`/`, `/criar`, `/pedido/[id]`, `/pedidos`) e API (`src/app/api/*`)
- `src/lib/`: regras do pedido (`orders-service.ts`), pagamentos (`payments.ts`), SSO (`auth.ts`),
  geração das imagens (`generator.ts` com os prompts, `pipeline.ts` com a fila), storage (`storage.ts`), banco (`db/`)
- `src/components/ui/`: componentes shadcn/ui
