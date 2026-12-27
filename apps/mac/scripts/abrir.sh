#!/usr/bin/env bash
# Liga o banco e o serviço local do app de teste, se preciso, e abre o app. É o que fazer depois
# de reiniciar o Mac: nada sobe sozinho com o sistema. O serviço é a versão instalada, guardada em
# DADOS: mudar ou compilar o repositório não a altera.
set -euo pipefail
. "$(dirname "$0")/comum.sh"

trancar
trap destrancar EXIT
# Com a migração começada não se adivinha em que ponto o banco ficou.
if migracao_pela_metade; then
  echo "A atualização parou no meio. As tarefas estão guardadas." \
    "Para terminar: bash $raiz/apps/mac/scripts/instalar.sh" >&2
  exit 1
fi
recuperar_troca
exigir_recibo
exigir_dependencias
exigir_docker
versao="$(do_recibo versao)"
[ -n "$versao" ] && [ -f "$versoes/$versao/apps/web/server.js" ] ||
  parar_com "A versão instalada do serviço não está em $versoes. Rode instalar.sh: as tarefas ficam."

endereco="$(endereco_do_banco ligar)"
[ -n "$endereco" ] || { echo "O banco local não subiu." >&2; exit 1; }
origem="http://127.0.0.1:$(do_recibo porta)"
# Um que nasceu e nunca respondeu, ou que responde erro, começa de novo.
if ! servico_e_o_mesmo || [ -z "$(do_recibo comando)" ] || ! conferir_servico "$origem" 2>/dev/null; then
  parar_servico
  servico_ligado=""
  ligar_servico "$endereco" "$versao" "$(do_recibo porta)" || { encerrar_ligado; exit 1; }
  conferir_servico "$origem" || {
    echo "O serviço está no ar, mas responde erro. O que ele disse está em $dados/servico.log." >&2
    exit 1
  }
fi
open "$app"
echo "Serviço local em http://127.0.0.1:$(do_recibo porta)."
