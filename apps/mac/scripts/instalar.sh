#!/usr/bin/env bash
# Instala o app de teste, ou atualiza o que este script instalou, e deixa no ar o serviço local,
# com conta sintética e banco próprio. Atualizar mantém as tarefas. É trabalho pesado.
# Para desfazer: remover.sh.
#
# Com o serviço no ar, só compila. Depois: parar, copiar o banco, migrar, provar a versão nova
# já no banco migrado, numa cópia descartável, trocar o app e fechar o recibo. A porta real só
# abre depois do recibo, e dali em diante não há volta nem restauração: alguém pode ter gravado.
# Antes disso, na falha, o que volta é conferido antes de ser anunciado.
#
#   PORTA=3217            porta do serviço local
#   PORTA_DO_BANCO=3218   porta do banco do app de teste, só na primeira instalação
#   DESTINO, DADOS        ver comum.sh
#   ESPACO_MINIMO_MB      o que precisa estar livre no disco; 1500 sem a variável
set -euo pipefail
. "$(dirname "$0")/comum.sh"

exigir_sistema
exigir_destino_sem_link
exigir_app_fechado
trancar
trap destrancar EXIT
recuperar_troca
# Uma atualização cortada depois de começar a migrar é terminada, com a cópia de antes dela.
copia=""
if migracao_pela_metade; then
  copia="$(ler "$troca" copia)"
  echo "Vou terminá-la. A cópia de antes dela está guardada."
fi
atualizando="" repondo="" recomecar=""
if instalacao_pela_metade; then
  recomecar=1
elif recibo_sem_app && [ -n "$(do_recibo versao)" ]; then
  echo "O app não está em $app: vou instalar de novo, com os mesmos dados."
  atualizando=1 repondo=1
elif [ -f "$recibo" ]; then
  exigir_recibo
  atualizando=1
elif [ -e "$app" ]; then
  parar_com "Há um app em $app que não foi instalado por este script."
fi
[ -z "$atualizando" ] || exigir_dependencias
exigir_docker

# O resto de uma instalação cortada sai inteiro, e ela começa de novo.
if [ -n "$recomecar" ]; then
  echo "A instalação anterior não terminou: vou desfazer o resto dela e recomeçar."
  parar_servico
  banco apagar
  rm -rf "$app" "${versoes:?}" "${copias:?}" "$dados/montagem"
  rm -f "$dados/conta.json" "$dados/segredos" "$dados/servico.log" "$recibo" "$troca"
fi

# Primeiro todas as conferências, que não mudam nada.
for pasta in "$raiz" "$dados"; do
  while [ ! -d "$pasta" ]; do pasta="$(dirname "$pasta")"; done
  livre="$(df -Pk "$pasta" | awk 'NR==2 { print int($4 / 1024) }')"
  [ "$livre" -ge "${ESPACO_MINIMO_MB:-1500}" ] ||
    parar_com "Há só $livre MB livres em $pasta, e é preciso ${ESPACO_MINIMO_MB:-1500}."
done
porta="${PORTA:-}"
if [ -n "$atualizando" ]; then
  [ -n "$porta" ] || porta="$(do_recibo porta)"
  # A porta do próprio serviço está ocupada por ele mesmo.
  if ! servico_e_o_mesmo || [ "$porta" != "$(do_recibo porta)" ]; then
    porta_livre "$porta" || parar_com "A porta $porta está ocupada. Escolha outra com PORTA=."
  fi
else
  porta="${porta:-3217}" porta_do_banco="${PORTA_DO_BANCO:-3218}"
  porta_livre "$porta" || parar_com "A porta $porta está ocupada. Escolha outra com PORTA=."
  porta_livre "$porta_do_banco" ||
    parar_com "A porta $porta_do_banco está ocupada. Escolha outra com PORTA_DO_BANCO=."
  # O registro de uma tentativa que falhou não impede a próxima.
  if [ -e "$dados" ] && [ -n "$(ls -A "$dados" | grep -vE '^(falha\.log|recibo\.plist\.novo)$')" ]; then
    parar_com "A pasta $dados já tem outra coisa."
  fi
fi

# Cópia mais antiga que o app instalado não mexe nele: o banco tem o que ela não conhece.
if [ -n "$atualizando" ]; then
  conferencia="$(banco conferir)" ||
    parar_com "Não consegui consultar o banco desta instalação."
  primeira() { printf '%s\n' "$conferencia" | sed -n "s/^$1: //p" | head -1; }
  if [ -n "$(primeira DESCONHECIDA)" ]; then
    parar_com "Esta cópia do repositório é mais antiga que o app instalado: o banco tem a migração $(primeira DESCONHECIDA), que ela não conhece. Atualize a cópia."
  fi
  if [ -n "$(primeira ALTERADA)" ]; then
    parar_com "A migração $(primeira ALTERADA), já aplicada no banco, está diferente nesta cópia."
  fi
fi

nova="v-$(date -u +%Y%m%d%H%M%S)-$$"
criou_dados="" criou_banco="" criou_app="" servico_ligado="" parou="" pronto="" endereco=""
# Na retomada, quem parou o serviço foi a execução cortada: a falha desta também o religa.
[ -z "$copia" ] || parou=1
etapa="preparar a instalação"

# Uma etapa nomeada: o que ela diz vai para o registro, e o nome dela, para a mensagem.
passo() {
  etapa="$1"
  shift
  echo "Passo: $etapa."
  "$@" >>"$registro" 2>&1
}

# Sobe uma versão sobre uma cópia descartável do banco e lê e grava por ela: é o que separa
# "funciona" de "está no ar e respondendo erro". Nada do que grava fica no banco.
conferir_em_prova() {
  local endereco_da_prova de_prova resultado=1
  endereco_da_prova="$(endereco_do_banco copiar-para-prova)"
  if [ -n "$endereco_da_prova" ]; then
    de_prova="$(porta_de_prova)"
    if subir_versao "$endereco_da_prova" "$1" "$de_prova"; then
      conferir_servico "http://127.0.0.1:$de_prova" --gravar && resultado=0
    fi
    encerrar_ligado
    banco fim-da-prova
  fi
  return "$resultado"
}

porta_de_prova() {
  local de_prova=$(($(do_recibo porta) + 1000))
  while ! porta_livre "$de_prova"; do de_prova=$((de_prova + 1)); done
  echo "$de_prova"
}

# Religa a anterior no banco de verdade e diz, em "volta", se ela voltou.
religar() {
  # Na retomada a falha pode vir antes de haver endereço: sem ele o serviço subiria só para errar.
  [ -n "$endereco" ] || endereco="$(endereco_do_banco ligar 2>>"$registro")"
  if [ -n "$endereco" ] &&
    ligar_servico "$endereco" "$(do_recibo versao)" "$(do_recibo porta)" >>"$registro" 2>&1; then
    volta="A versão anterior voltou ao ar."
  else
    encerrar_ligado
    volta="A versão anterior NÃO voltou. Para tentar de novo: bash $raiz/apps/mac/scripts/abrir.sh"
  fi
}

# O diário sai quando não há mais o que terminar nem o que restaurar, e antes de a porta real
# abrir de novo: depois que alguém grava, nenhuma execução pode voltar à cópia.
largar_diario() { rm -f "$troca" "$troca.novo"; }

# Depois de o app e a versão nova saírem: o que dizer do banco e do serviço anterior. Duas
# linhas, em "situacao" e "volta", e nada é afirmado sem ter sido conferido.
voltar_o_servico() {
  local versao
  versao="$(do_recibo versao)"
  # Um corte no meio da parada deixa o serviço saindo: termina de parar antes de decidir.
  [ -z "$parou" ] || parar_servico >>"$registro" 2>&1
  if [ ! -f "$versoes/$versao/apps/web/server.js" ]; then
    situacao="O banco e as tarefas não foram apagados."
    volta="O serviço da versão anterior não está neste computador: rode instalar.sh de novo."
  elif [ -z "$parou" ] && servico_e_o_mesmo; then
    largar_diario
    if conferir_servico "http://127.0.0.1:$(do_recibo porta)" >>"$registro" 2>&1; then
      situacao="Nada foi perdido: o banco não foi tocado, e conferi que a versão anterior responde."
      volta="A versão anterior continua no ar."
    else
      situacao="O banco não foi tocado, mas a versão anterior não respondeu à conferência."
      volta="Para religar: bash $raiz/apps/mac/scripts/abrir.sh. O motivo está em $registro."
    fi
  elif conferir_em_prova "$versao" >>"$registro" 2>&1; then
    situacao="Nada foi perdido: conferi que a versão anterior lê e grava neste banco."
    largar_diario
    if [ -n "$parou" ]; then
      religar
    else
      volta="O serviço já estava parado. Para ligar: bash $raiz/apps/mac/scripts/abrir.sh"
    fi
  elif [ -z "$copia" ]; then
    largar_diario
    situacao="A versão anterior não passou na conferência. Nada foi apagado; o motivo está em $registro."
    volta="As cópias do banco, se houver, estão em $copias."
  elif ! banco restaurar "$copia" >>"$registro" 2>&1; then
    situacao="A versão anterior não funciona no banco já migrado, e voltar à cópia FALHOU. As tarefas estão no banco e em $copia."
    volta="Para restaurar: $(comando_para_restaurar "$copia"). Depois: bash $raiz/apps/mac/scripts/instalar.sh"
  elif conferir_em_prova "$versao" >>"$registro" 2>&1; then
    # A porta real esteve fechada desde antes da cópia: nada foi escrito entre as duas.
    situacao="A versão anterior não funcionava no banco já migrado: ele voltou à cópia feita antes de migrar, sem nada escrito entre as duas."
    largar_diario
    religar
  else
    situacao="O banco voltou à cópia feita antes de migrar, mas a versão anterior não passou na conferência."
    volta="O motivo está em $registro. A cópia está em $copia. Para terminar: bash $raiz/apps/mac/scripts/instalar.sh"
  fi
}

# Na falha, sai só o que esta execução criou. A instalação anterior e as tarefas dela ficam.
desfazer() {
  [ -z "$pronto" ] || return 0
  # Um segundo Ctrl-C, ou o Terminal fechado, não interrompe a arrumação.
  trap '' INT TERM HUP PIPE
  set +e
  # Quem diz se a troca fechou é o recibo, e não até onde o script chegou.
  if [ -f "$recibo" ] && [ "$(do_recibo versao)" = "$nova" ]; then
    concluir
    echo "Interrompido depois de instalar: a versão nova está instalada." \
      "Para ligar e abrir: bash $raiz/apps/mac/scripts/abrir.sh" >&3
    return
  fi
  encerrar_ligado
  parar_versao "$nova"
  # O app anterior sempre volta: o que não fechou o recibo não fica.
  if [ -e "$anterior" ]; then
    rm -rf "$app"
    mv "$anterior" "$app"
  elif [ -n "$criou_app" ]; then
    rm -rf "$app"
  fi
  rm -rf "$novo" "$versoes/.parcial" "$dados/montagem"
  rm -f "$recibo.novo" "$copias/.parcial"

  if [ -z "$atualizando" ]; then
    [ -z "$criou_banco" ] || banco apagar >>"$registro" 2>&1
    if [ -n "$criou_dados" ]; then
      rm -rf "${versoes:?}"
      rm -f "$dados/conta.json" "$dados/segredos" "$dados/servico.log" "$recibo"
    fi
    largar_diario
    {
      echo "A instalação falhou ao $etapa. O erro completo está em $registro."
      echo "O que ela tinha criado foi desfeito."
    } >&3
    return
  fi

  rm -rf "${versoes:?}/$nova"
  local migracao situacao volta
  migracao="$(sed -n 's/^MIGRACAO: //p' "$registro" 2>/dev/null | tail -1)"
  [ -z "$migracao" ] || etapa="$etapa $migracao"
  voltar_o_servico
  {
    echo "A atualização falhou ao $etapa. O erro completo está em $registro."
    echo "$situacao"
    echo "$volta"
  } >&3
}

# Depois que o recibo passou a ser o da versão nova: tira o que só servia à troca.
concluir() {
  rm -rf "$anterior" "${dados:?}/montagem"
  rm -f "$recibo.novo"
  # Ficam a atual e a anterior. Só saem as que este script criou.
  local pasta
  for pasta in "$versoes"/v-*; do
    case "${pasta##*/}" in
      "$(do_recibo versao)" | "$(do_recibo anterior)") ;;
      *) rm -rf "$pasta" ;;
    esac
  done
  # Atualizado, das cópias ficam as duas últimas. Os nomes começam pela data.
  local todas=("$copias"/*.dump) sobra
  for ((sobra = 0; sobra < ${#todas[@]} - 2; sobra++)); do rm -f "${todas[sobra]}"; done
  # O diário sai por último.
  largar_diario
}

# As mensagens finais saem por aqui: numa falha dentro de uma etapa, 2 ainda aponta o registro.
exec 3>&2
trap 'desfazer; destrancar' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

if [ -z "$atualizando" ]; then
  criou_dados=1
  mkdir -p "$dados"
  chmod 700 "$dados"
  valor="$(openssl rand -hex 16)"
  # O recibo aparece inteiro ou não aparece.
  plutil -create xml1 "$recibo.novo"
  for campo in "valor=$valor" "app=$app" "porta=$porta" "portaDoBanco=$porta_do_banco" \
    "projeto=app-de-teste-${valor:0:12}" "identificador=$(identificador_deste_destino)" \
    "processo=" "comando=" "inicio=" "versao=" "anterior=" "copia=$raiz"; do
    plutil -insert "${campo%%=*}" -string "${campo#*=}" "$recibo.novo"
  done
  mv "$recibo.novo" "$recibo"
  # Segredos só deste computador, que valem enquanto a instalação existir.
  (umask 077 && printf 'SESSAO_SEGREDO=%s\nRECIBO_CHAVE=%s\n' \
    "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" >"$dados/segredos")
fi
mkdir -p "$versoes"
(umask 077 && : >"$registro")

compilar_servico() {
  (
    cd "$raiz/apps/web" &&
      NEXT_TELEMETRY_DISABLED=1 SERVICO_AUTONOMO=1 COMPILACAO_DE_PROVA=1 pnpm -s build
  )
}

# A saída independente do Next, com os arquivos estáticos, em uma pasta que se basta.
preparar_versao() {
  local saida="$raiz/apps/web/.next" parcial="$versoes/.parcial" inteira ligacao alvo
  rm -rf "$parcial"
  mkdir -p "$parcial"
  cp -R "$saida/standalone/." "$parcial/"
  cp -R "$saida/static" "$parcial/apps/web/.next/static"
  [ ! -d "$raiz/apps/web/public" ] || cp -R "$raiz/apps/web/public" "$parcial/apps/web/public"
  # Arquivo de ambiente de quem compila não vai junto.
  find "$parcial" -name '.env*' -delete
  [ -f "$parcial/apps/web/server.js" ] || { echo "A compilação não gerou o servidor."; return 1; }
  inteira="$(cd "$parcial" && pwd -P)"
  find "$parcial" -type l | while read -r ligacao; do
    alvo="$(realpath "$ligacao")" || { echo "Link quebrado: $ligacao"; exit 1; }
    case "$alvo" in
      "$inteira"/*) ;;
      *) echo "Dependência fora do lugar: $ligacao aponta para $alvo"; exit 1 ;;
    esac
  done
  mv "$parcial" "$versoes/$nova"
}

montar_app() {
  printf '{"api":"http://127.0.0.1:%s","email":"a@exemplo.invalid","senha":"senha-sintetica-local"}\n' \
    "$porta" >"$dados/conta.json"
  bash "$raiz/apps/mac/scripts/construir.sh" --conta "$dados/conta.json" \
    --recibo "$(do_recibo valor)" --identificador "$(do_recibo identificador)" \
    --destino "$dados/montagem"
}

# O diário da troca: a versão que está entrando, se não havia app e, antes de migrar, onde está a
# cópia do banco.
anotar_troca() {
  plutil -create xml1 "$troca.novo"
  plutil -insert versao -string "$nova" "$troca.novo"
  [ -e "$app" ] || plutil -insert semApp -string 1 "$troca.novo"
  [ -z "$copia" ] || plutil -insert copia -string "$copia" "$troca.novo"
  mv "$troca.novo" "$troca"
}

trocar_app() {
  mkdir -p "$destino"
  # O app anterior só sai quando o recibo já é o da versão nova.
  rm -rf "$novo" "$anterior"
  cp -R "$dados/montagem/$arquivo.app" "$novo"
  if [ -e "$app" ]; then mv "$app" "$anterior"; else criou_app=1; fi
  mv "$novo" "$app"
}

# Tudo o que muda no recibo entra de uma vez: antes disso vale a versão anterior, depois a nova.
# O serviço ainda não subiu.
fechar_recibo() {
  gravar_recibo "porta=$porta" "anterior=$(do_recibo versao)" "versao=$nova" "copia=$raiz" \
    "processo=" "comando=" "inicio=" "removido="
}

# O que há numa cópia, sem o que muda a cada vez que o app é aberto: as sessões e a senha
# aleatória que o pg_restore põe no começo e no fim.
retrato_da_copia() {
  docker exec -i "$1" pg_restore --file=- <"$2" |
    awk '/^\\(un)?restrict /{next} /^COPY identity\.session /{pula=1} !pula{print} pula&&/^\\\.$/{pula=0}' |
    shasum -a 256
}

# Cópia do banco, neste computador, antes de qualquer migração. Nenhuma sai enquanto a
# atualização não termina bem, e tentar de novo sobre o mesmo banco não cria outra.
copiar_banco() {
  local conteiner parcial="$copias/.parcial"
  conteiner="$(do_recibo projeto)-banco-1"
  mkdir -p "$copias"
  chmod 700 "$copias"
  (umask 077 && docker exec "$conteiner" pg_dump -U postgres --format=custom app >"$parcial")
  # Só vira cópia o que o pg_restore lê até o fim.
  docker exec -i "$conteiner" pg_restore --file=/dev/null <"$parcial"
  local todas=("$copias"/*.dump) ultima
  ultima="${todas[${#todas[@]} - 1]}"
  if [ -f "$ultima" ] &&
    [ "$(retrato_da_copia "$conteiner" "$parcial")" = "$(retrato_da_copia "$conteiner" "$ultima")" ]; then
    rm -f "$parcial"
    copia="$ultima"
    return
  fi
  copia="$copias/$(date -u +%Y%m%dT%H%M%SZ)-$$.dump"
  mv "$parcial" "$copia"
}

anotar_troca
passo "compilar o serviço" compilar_servico
passo "preparar a versão nova" preparar_versao
passo "montar o app" montar_app
etapa="ligar o banco local"
if [ -n "$atualizando" ]; then
  endereco="$(endereco_do_banco ligar 2>>"$registro")"
else
  criou_banco=1
  endereco="$(endereco_do_banco criar 2>>"$registro")"
fi
[ -n "$endereco" ] || exit 1

if [ -n "$atualizando" ]; then
  etapa="parar o serviço anterior"
  exigir_app_fechado
  parou=1
  parar_servico
  # Só copia o que ainda não começou a migrar: a cópia da execução cortada é a que vale.
  if [ -z "$copia" ] && [ -n "$(primeira FALTA)" ]; then
    passo "copiar o banco antes de migrar" copiar_banco
  fi
  [ -z "$copia" ] || anotar_troca
  passo "aplicar a migração" banco atualizar
fi
passo "conferir a versão nova" conferir_em_prova "$nova"
passo "trocar o app" trocar_app
etapa="fechar o recibo"
fechar_recibo

# Daqui em diante não há volta: a porta real abre, alguém pode gravar, e restaurar apagaria.
echo "Passo: ligar o serviço."
if ! ligar_servico "$endereco" "$nova" "$porta" >>"$registro" 2>&1; then
  motivo="$(tail -n 1 "$registro")"
  encerrar_ligado || true
  concluir
  pronto=1
  {
    echo "A versão nova está instalada, mas o serviço não subiu: $motivo"
    echo "Para ligar e abrir: bash $raiz/apps/mac/scripts/abrir.sh. O que o serviço disse está em $dados/servico.log."
  } >&2
  exit 1
fi
concluir
rm -f "$registro"
pronto=1

echo "Instalado em $app. Serviço local em http://127.0.0.1:$porta."
echo "Depois de reiniciar o Mac: bash apps/mac/scripts/abrir.sh"
echo "Para desfazer: bash apps/mac/scripts/remover.sh"
