#!/usr/bin/env bash
# Liga o serviço sozinho quando a pessoa entra no Mac, ou desfaz isso. Mexe nos itens de início:
# só com o sim do responsável. DESTINO e DADOS: os mesmos da instalação.
#
#   inicio.sh instalar | remover
#
#   PASTA_DE_AGENTES=pasta  para prova: grava o agente ali e não chama o launchd
set -euo pipefail
. "$(dirname "$0")/comum-ambiente.sh"

case "$*" in
  instalar)
    exigir_instalacao
    [ "$(do_recibo tipo)" = ambiente ] ||
      parar_com "Esta instalação usa o serviço publicado: não há serviço para ligar neste Mac."
    desligar_o_inicio
    mkdir -p "$agentes"
    cp "$dados/inicio.plist" "$(agente_instalado)"
    [ -n "${PASTA_DE_AGENTES:-}" ] || launchctl bootstrap "gui/$(id -u)" "$(agente_instalado)"
    echo "Pronto: o serviço liga quando você entrar no Mac."
    ;;
  remover)
    exigir_instalacao
    desligar_o_inicio
    echo "Pronto: o serviço não liga mais sozinho. O atalho continua em \"$atalho\"."
    ;;
  *) echo "Uso: inicio.sh instalar | remover" >&2; exit 64 ;;
esac
