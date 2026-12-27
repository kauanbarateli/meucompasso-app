#!/usr/bin/env bash
# Mede a primeira tela com dados locais e volume alto, no app de ensaio e contra o serviço de
# mentira: sem banco, sem Next e sem o app instalado. É trabalho pesado.
#
#   medir-primeira-tela.sh            compila e mede
#   medir-primeira-tela.sh compilar   só compila, em dist/mac/medida
#   medir-primeira-tela.sh medir      mede o que já está compilado, também num Mac sem Xcode
#
#   TAREFAS  quantas tarefas na cópia (10000)     VEZES  quantas aberturas (10)
#
# O resultado sai na tela e em dist/mac/provas/primeira-tela.json.
set -euo pipefail

raiz="$(cd "$(dirname "$0")/../../.." && pwd -P)"
pasta="$raiz/dist/mac/medida"
# Só deste ensaio: nem a do app instalado, nem as dos outros ensaios.
porta=3267

compilar() {
  rm -rf "$pasta"
  mkdir -p "$pasta"
  printf '{"api":"http://127.0.0.1:%s"}\n' "$porta" >"$pasta/conta.json"
  bash "$raiz/apps/mac/scripts/construir.sh" --ensaio --conta "$pasta/conta.json" --destino "$pasta/app"
}

medir() {
  [ -d "$pasta/app" ] || { echo "Falta compilar: medir-primeira-tela.sh compilar" >&2; exit 64; }
  cd "$raiz"
  ENSAIO_DA_MEDIDA="$pasta" pnpm exec vitest run --project unidade --maxWorkers 1 \
    apps/mac/tests/primeira-tela
}

case "${1:-tudo}" in
  compilar) compilar ;;
  medir) medir ;;
  tudo) compilar && medir ;;
  *)
    echo "Uso: medir-primeira-tela.sh [compilar | medir]" >&2
    exit 64
    ;;
esac
