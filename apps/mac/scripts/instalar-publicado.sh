#!/usr/bin/env bash
# Instala, ou atualiza, o app de verdade ligado a um serviço publicado. O app leva só o endereço:
# a entrada é na janela do app, e nada neste Mac precisa ficar ligado. É trabalho pesado.
# Para desfazer: remover-do-ambiente.sh.
#
#   instalar-publicado.sh https://endereco-do-servico
#   instalar-publicado.sh https://endereco-do-servico --sem-conferir-versao
#   instalar-publicado.sh --entrei   depois da primeira entrada: tira o que ligava o serviço local
#
#   --sem-conferir-versao  segue quando não dá para comparar o que está no ar com este app
#   DESTINO, DADOS         ver comum-ambiente.sh
#   PROVA_SEM_SERVICO=1    não pergunta nada ao endereço; só fora do destino de sempre
set -euo pipefail
. "$(dirname "$0")/comum-ambiente.sh"

# O atalho fica até haver entrada no publicado: até lá, é o caminho de volta ao serviço deste Mac.
tirar_o_que_ligava() {
  if [ -f "$atalho" ] && grep -qF "$(printf '%q' "$dados/ligar.sh")" "$atalho"; then rm -f "$atalho"; fi
  rm -f "$dados/ligar.sh" "$dados/ligar.log"
}

if [ "$*" = --entrei ]; then
  exigir_instalacao
  [ "$(do_recibo tipo)" = publicado ] || parar_com "Esta instalação não usa um serviço publicado."
  ja_entrou "$(do_recibo servico)" "$(do_recibo identificador)" ||
    parar_com "Ainda não há entrada no serviço publicado neste Mac. Abra o app, entre e rode de novo."
  trancar
  trap destrancar EXIT
  tirar_o_que_ligava
  echo "Pronto: o atalho do serviço deste Mac saiu. O ambiente e o banco ficam."
  exit 0
fi

sem_conferir=""
if [ $# -eq 2 ] && [ "$2" = --sem-conferir-versao ]; then
  sem_conferir="$2"
elif [ $# -ne 1 ]; then
  echo "Uso: instalar-publicado.sh https://endereco-do-servico [--sem-conferir-versao] | --entrei" >&2
  exit 64
fi
# O endereço vai no app e dá nome às pastas e aos itens do Chaveiro: sempre em minúsculas.
servico="$(printf '%s' "${1%/}" | tr '[:upper:]' '[:lower:]')"
# Um nome de domínio: número de IP e "localhost" são deste Mac ou da rede dele.
[[ "$servico" =~ ^https://([a-z0-9-]+\.)+[a-z][a-z0-9-]*(:[0-9]+)?$ ]] &&
  ! [[ "$servico" =~ \.localhost(:|$) ]] ||
  parar_com "Diga o endereço do serviço publicado: começa em https://, não leva caminho e não é deste Mac."

echo "Nada passa de um serviço para o outro: o que foi criado em outro não aparece neste, e o que"
echo "estiver por enviar a outro não sai. Se falta enviar, interrompa (Ctrl-C), envie pelo app e rode de novo."

exigir_sistema
exigir_destino_sem_link
identificador="$(identificador_do_app)"
deste="$(git -C "$raiz" rev-parse HEAD)"
if [ "${PROVA_SEM_SERVICO:-}" = 1 ]; then
  [ "$identificador" != "$identificador_base" ] ||
    parar_com "PROVA_SEM_SERVICO só vale fora de $destino_padrao."
else
  exigir_servico_publicado "$servico" "$deste" "$sem_conferir"
fi
exigir_dependencias
exigir_app_fechado

trancar
a_desfazer=""
# Troca que não terminou, por falha ou interrupção: voltam na hora o app e o recibo de antes.
arrumar() {
  if [ -n "$a_desfazer" ]; then
    [ -e "$app" ] || [ ! -e "$anterior" ] || mv "$anterior" "$app"
    if [ -e "$recibo.anterior" ]; then mv "$recibo.anterior" "$recibo"; else rm -f "$recibo"; fi
    echo "A troca não terminou: voltou o que havia antes." >&2
  fi
  rm -rf "$novo" "$dados/montagem" "$recibo.novo"
  destrancar
}
trap arrumar EXIT
# Um corte sem aviso, no meio da troca, deixou o app anterior de lado: ele volta antes de tudo.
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
rm -rf "$novo" "$anterior"
cp -R "$dados/montagem/$arquivo.app" "$novo"

# A montagem demora: o app pode ter sido aberto nesse meio-tempo.
exigir_app_fechado
echo "Passo: trocar o app."
rm -f "$recibo.anterior"
[ ! -e "$recibo" ] || cp "$recibo" "$recibo.anterior"
a_desfazer=1
# O recibo vem antes do app: cortado aqui, rodar de novo reconhece o que é desta instalação.
plutil -create xml1 "$recibo.novo"
for campo in "tipo=publicado" "valor=$valor" "app=$app" "identificador=$identificador" \
  "servico=$servico" "versao=$deste"; do
  plutil -insert "${campo%%=*}" -string "${campo#*=}" "$recibo.novo"
done
mv "$recibo.novo" "$recibo"
[ ! -e "$app" ] || mv "$app" "$anterior"
mv "$novo" "$app"
a_desfazer=""
rm -rf "$anterior" "$registro" "$recibo.anterior"

# O início automático do serviço deste Mac sai já: este app não o usa.
desligar_o_inicio
rm -f "$dados/inicio.plist"
! ja_entrou "$servico" "$identificador" || tirar_o_que_ligava

echo "Instalado em $app, ligado a $servico."
echo "Abra o app e entre ou crie a conta na própria janela. O navegador é a alternativa."
[ ! -f "$atalho" ] ||
  echo "O atalho \"Ligar o serviço\" fica até você entrar. Depois, rode: instalar-publicado.sh --entrei"
