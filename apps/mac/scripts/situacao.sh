#!/usr/bin/env bash
# Diz o que está instalado e no ar. Só olha: não liga, não desliga e não apaga nada.
set -euo pipefail
. "$(dirname "$0")/comum.sh"

if [ ! -f "$recibo" ]; then
  echo "App de teste: não instalado por este script (sem recibo em $dados)."
  [ -e "$app" ] && echo "Há um app em $app que não é desta instalação."
  exit 0
fi
problema="$(problema_do_recibo)"
echo "App de teste: ${problema:-instalado em $app.}"
if servico_e_o_mesmo; then
  echo "Serviço: no ar em http://127.0.0.1:$(do_recibo porta) (processo $(do_recibo processo))."
else
  echo "Serviço: parado. Para ligar e abrir o app: bash apps/mac/scripts/abrir.sh"
fi
if docker info >/dev/null 2>&1; then
  echo "Banco: $(banco situacao)."
else
  echo "Banco: o Docker não está respondendo."
fi
