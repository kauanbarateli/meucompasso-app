#!/usr/bin/env bash
# Ensaio do app com janela, contra um serviço local descartável. Só abre o app de ensaio.
#
#   ensaiar.sh compilar   monta o serviço e duas versões do app, a segunda com outro nome (pesado)
#   ensaiar.sh rodar      liga o serviço, conduz o app, grava as capturas e apaga o que criou
set -euo pipefail

raiz="$(cd "$(dirname "$0")/../../.." && pwd)"
ensaio="$raiz/dist/mac/ensaio"
# Nunca a 3217 nem a 3218: são as do app instalado neste Mac.
porta="${PORTA:-3257}"

case "${1:-}" in
  compilar)
    rm -rf "$ensaio"
    mkdir -p "$ensaio"
    printf '{"api":"http://127.0.0.1:%s","email":"ensaio@exemplo.invalid","senha":"%s"}\n' \
      "$porta" "$(openssl rand -hex 12)" >"$ensaio/conta.json"
    printf '{"name":"Nome Trocado no Ensaio"}\n' >"$ensaio/produto.json"
    (cd "$raiz/apps/web" && NEXT_TELEMETRY_DISABLED=1 pnpm -s build)
    (cd "$raiz" && git apply provas-ms53/para-antes.patch && ! grep -q focoAoCancelar packages/ui/menu-de-contexto.tsx)
    bash "$raiz/apps/mac/scripts/construir.sh" --ensaio --conta "$ensaio/conta.json" \
      --destino "$ensaio/antes"
    (cd "$raiz" && git apply -R provas-ms53/para-antes.patch && grep -q focoAoCancelar packages/ui/menu-de-contexto.tsx)
    bash "$raiz/apps/mac/scripts/construir.sh" --ensaio --conta "$ensaio/conta.json" \
      --produto "$ensaio/produto.json" --destino "$ensaio/depois"
    ;;
  rodar)
    cd "$raiz"
    ENSAIO_DO_APP="$ensaio" APP_ORIGEM="http://127.0.0.1:$porta" \
      node infra/banco/com-base.ts pnpm exec vitest run --project unidade apps/mac/tests/ensaio
    ;;
  *)
    echo "Uso: ensaiar.sh compilar | rodar" >&2
    exit 64
    ;;
esac
