#!/usr/bin/env bash
# Gera deploy/retro-avatar-squarecloud.zip JÁ BUILDADO (o Square Cloud só executa, não compila nem instala).
# Preserva o arquivo de variáveis (.env) e a pasta certs/ que você colocou em deploy/squarecloud/.
set -euo pipefail
WEB="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$WEB/../deploy/squarecloud"
ZIP="$WEB/../deploy/retro-avatar-squarecloud.zip"

cd "$WEB"
npm run build

mkdir -p "$OUT"
find "$OUT" -mindepth 1 -maxdepth 1 ! -name '.env' ! -name certs -exec rm -rf {} +
cp -a .next/standalone/. "$OUT/"
rm -rf "$OUT/data"
cp squarecloud/start.js squarecloud/squarecloud.app "$OUT/"

[ -f "$OUT/.env" ] || echo "AVISO: falta deploy/squarecloud/.env (veja docs/deploy-squarecloud.md)"
[ -f "$OUT/certs/postgres.pem" ] || echo "AVISO: falta deploy/squarecloud/certs/postgres.pem (certificado do Postgres)"

rm -f "$ZIP"
(cd "$OUT" && zip -qr "$ZIP" . -x 'data/*')
echo "Pronto: $ZIP ($(du -h "$ZIP" | cut -f1))"
