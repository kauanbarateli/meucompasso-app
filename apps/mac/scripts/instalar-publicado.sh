#!/usr/bin/env bash
# Instala, ou atualiza, o app de verdade ligado a um serviço publicado. O app leva só o endereço:
# a entrada é pelo navegador, e nada neste Mac precisa ficar ligado. É trabalho pesado.
# Para desfazer: remover-do-ambiente.sh.
#
#   instalar-publicado.sh https://endereco-do-servico
#
#   DESTINO, DADOS       ver comum-ambiente.sh
#   PROVA_SEM_SERVICO=1  não pergunta nada ao endereço; só fora do destino de sempre
set -euo pipefail
. "$(dirname "$0")/comum-ambiente.sh"

[ $# -eq 1 ] || { echo "Uso: instalar-publicado.sh https://endereco-do-servico" >&2; exit 64; }
servico="${1%/}"
[[ "$servico" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ ]] &&
  ! [[ "$servico" =~ ^https://(localhost|127\.0\.0\.1)(:|$) ]] ||
  parar_com "Diga o endereço do serviço publicado: começa em https://, não leva caminho e não é deste Mac."

exigir_sistema
exigir_destino_sem_link
identificador="$(identificador_do_app)"
deste="$(git -C "$raiz" rev-parse HEAD)"
if [ "${PROVA_SEM_SERVICO:-}" = 1 ]; then
  [ "$identificador" != "$identificador_base" ] ||
    parar_com "PROVA_SEM_SERVICO só vale fora de $destino_padrao."
else
  exigir_servico_publicado "$servico" "$deste"
fi
exigir_dependencias
exigir_app_fechado

trancar
trap 'rm -rf "$novo" "$dados/montagem"; destrancar' EXIT
# Um corte no meio da troca deixou o app anterior de lado: ele volta antes de tudo.
if [ -e "$anterior" ]; then
  [ -e "$app" ] && rm -rf "$anterior" || mv "$anterior" "$app"
fi
if [ -e "$recibo" ]; then
  exigir_instalacao
  valor="$(do_recibo valor)"
else
  [ ! -e "$app" ] || parar_com "Há um app em $app que não foi instalado por este script."
  valor="$(openssl rand -hex 16)"
fi

mkdir -p "$dados" "$destino"
chmod 700 "$dados"
rm -rf "$dados/montagem"
echo "Passo: montar o app."
(umask 077 && : >"$registro")
bash "$raiz/apps/mac/scripts/construir.sh" --servico "$servico" \
  --recibo "$valor" --identificador "$identificador" --destino "$dados/montagem" \
  >>"$registro" 2>&1 || parar_com "A montagem falhou. O erro está em $registro."

# O recibo vem antes do app: cortado aqui, rodar de novo reconhece o que é desta instalação.
plutil -create xml1 "$recibo.novo"
for campo in "tipo=publicado" "valor=$valor" "app=$app" "identificador=$identificador" \
  "servico=$servico" "versao=$deste"; do
  plutil -insert "${campo%%=*}" -string "${campo#*=}" "$recibo.novo"
done
mv "$recibo.novo" "$recibo"

echo "Passo: trocar o app."
rm -rf "$novo" "$anterior"
cp -R "$dados/montagem/$arquivo.app" "$novo"
[ ! -e "$app" ] || mv "$app" "$anterior"
mv "$novo" "$app"
rm -rf "$anterior" "$registro"

# O que ligava o serviço deste Mac sai: este app não o usa mais. O ambiente e o banco ficam.
desligar_o_inicio
if [ -f "$atalho" ] && grep -qF "$(printf '%q' "$dados/ligar.sh")" "$atalho"; then rm -f "$atalho"; fi
rm -f "$dados/ligar.sh" "$dados/ligar.log" "$dados/inicio.plist"

echo "Instalado em $app, ligado a $servico."
echo "Abra o app e entre pelo navegador. O que foi criado em outro serviço não passa para este."
