#!/usr/bin/env bash
# Tira o app de teste e o serviço que o instalar.sh pôs, e conserva o banco, as tarefas e as
# cópias, dizendo onde ficaram. Sem recibo, ou com o app diferente do recibo, não toca em nada.
#
#   --apagar-dados   apaga também o banco, as tarefas, as cópias e os dados. Mostra o que vai
#                    sumir e pede que a pessoa digite a confirmação
#   --sem-perguntar  só com --apagar-dados: apaga sem perguntar, para os ensaios
#   DESTINO, DADOS   os mesmos da instalação; ver comum.sh
set -euo pipefail
. "$(dirname "$0")/comum.sh"

apagar="" sem_perguntar=""
case "$*" in
  "") ;;
  "--apagar-dados") apagar=1 ;;
  "--apagar-dados --sem-perguntar") apagar=1 sem_perguntar=1 ;;
  *) echo "Uso: remover.sh [--apagar-dados [--sem-perguntar]]" >&2; exit 64 ;;
esac

trancar
trap destrancar EXIT
exigir_app_fechado
recuperar_troca
# Depois de removido, o app não está mais lá, e o recibo diz por quê.
removido=""
if recibo_sem_app && [ -n "$(do_recibo removido)" ]; then removido=1; else exigir_recibo; fi
exigir_dependencias
exigir_docker

# O caminho de outro app instalado com o mesmo identificador, e portanto com os mesmos dados.
outro_app_com() {
  local info outro
  for info in "$destino_padrao"/*.app/Contents/Info.plist /Applications/*.app/Contents/Info.plist \
    "$destino"/*.app/Contents/Info.plist; do
    outro="${info%/Contents/Info.plist}"
    [ -f "$info" ] && ! [ "$outro" -ef "$app" ] || continue
    if [ "$(ler "$info" CFBundleIdentifier 2>/dev/null)" = "$1" ]; then
      echo "$outro"
      return
    fi
  done
}
identificador="$(do_recibo identificador)"
projeto="$(do_recibo projeto)"
dados_do_app="$HOME/Library/Containers/$identificador"

contar_tarefas() {
  banco ligar >/dev/null 2>&1 &&
    docker exec "$projeto-banco-1" psql -U postgres -d app -tAc "SELECT count(*) FROM tasks" 2>/dev/null
}

mostrar_o_que_vai_sumir() {
  local quantas copia
  quantas="$(contar_tarefas || true)"
  echo "Vai sumir, sem volta:"
  [ -n "$removido" ] || echo "  o app $app"
  echo "  o banco, no volume ${projeto}_dados do Docker, com ${quantas:-um número não conferido de} tarefas"
  for copia in "$copias"/*.dump; do
    [ ! -f "$copia" ] || echo "  a cópia $copia"
  done
  echo "  os dados da instalação em $dados"
  [ -n "$removido" ] || echo "  os dados locais do app, em $dados_do_app"
}

if [ -n "$apagar" ] && [ -z "$sem_perguntar" ]; then
  [ -t 0 ] || parar_com "Sem terminal para confirmar. Rode num terminal, ou acrescente --sem-perguntar."
  mostrar_o_que_vai_sumir
  resposta=""
  read -r -p "Para apagar, digite APAGAR: " resposta || true
  [ "$resposta" = "APAGAR" ] || parar_com "A confirmação não foi digitada."
fi

# O app sai por último: se algo falhar antes, ele e o recibo ficam para rodar de novo.
parar_servico
if [ -n "$apagar" ]; then
  vizinho="$(outro_app_com "$identificador")"
  banco apagar
  # O macOS não deixa outro programa abrir o contêiner do app: quem apaga os dados é ele mesmo.
  if [ -n "$removido" ]; then
    echo "O app já tinha sido removido: os dados locais dele, em $dados_do_app, ficam."
  elif [ -n "$vizinho" ]; then
    echo "Outro app instalado usa o mesmo identificador, $vizinho: os dados locais ficam."
  else
    "$app/Contents/MacOS/$arquivo" --apagar-dados
  fi
else
  banco parar
  [ -n "$removido" ] || gravar_recibo "removido=1" "processo=" "comando=" "inicio="
fi
if [ -z "$removido" ]; then
  /System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister \
    -u "$app" 2>/dev/null || true
  rm -rf "$app"
fi
# Um serviço deixado por um corte, que o recibo não conhece, também sai.
for pasta in "$versoes"/v-*; do parar_versao "${pasta##*/}"; done
# Só o que a instalação criou.
rm -rf "${dados:?}/montagem" "${versoes:?}" "$novo" "$anterior"
rm -f "$dados/conta.json" "$dados/servico.log" "$registro"

if [ -n "$apagar" ]; then
  rm -rf "${copias:?}"
  rm -f "$dados/segredos" "$recibo" "$troca" "$troca.novo" "$trava"
  rmdir "$dados" 2>/dev/null || true
  echo "Apagado. Sobra a pasta vazia do contêiner em $dados_do_app, que só o macOS apaga."
else
  echo "Removidos o app e o serviço. Ficaram:"
  echo "  o banco, com as tarefas, no volume ${projeto}_dados do Docker"
  echo "  as cópias do banco em $copias"
  echo "  o recibo e os segredos locais em $dados"
  echo "Para instalar de novo, com as mesmas tarefas: bash apps/mac/scripts/instalar.sh"
  echo "Para apagar o que ficou: bash apps/mac/scripts/remover.sh --apagar-dados"
fi
