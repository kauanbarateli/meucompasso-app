# Lido por instalar-no-ambiente.sh, instalar-publicado.sh, remover-do-ambiente.sh e inicio.sh: o
# app de verdade, ligado ao ambiente de uso deste Mac (infra/uso) ou a um serviço publicado. Nada
# aqui toca o banco do ambiente nem o app de teste.
#
#   DESTINO=pasta  onde o app fica, no lugar de ~/Applications
#   DADOS=pasta    onde ficam o recibo e o que liga o serviço
. "$(dirname "${BASH_SOURCE[0]}")/comum.sh"

# Com sudo, o app, o recibo e o item de início sairiam como do administrador, e não da pessoa.
[ "$(id -u)" -ne 0 ] || { echo "Rode sem sudo. Nada foi feito." >&2; exit 1; }

arquivo="$(ler "$identidade" arquivo)"
dados="${DADOS:-$HOME/Library/Application Support/$(ler "$identidade" pastaDeDados)-instalacao}"
dados="${dados%/}"
app="$destino/$arquivo.app"
recibo="$dados/recibo.plist"
trava="$dados.trava"
# comum.sh tirou estes da pasta do app de teste: aqui o registro é desta, e o resto não existe.
registro="$dados/falha.log"
unset versoes copias troca
novo="$destino/.$arquivo.novo" anterior="$destino/.$arquivo.anterior"
# O que a pessoa abre para ligar o serviço: fica ao lado do app, e é o nome que o app diz.
atalho="$destino/Ligar o serviço.command"
agentes="${PASTA_DE_AGENTES:-$HOME/Library/LaunchAgents}"

# No destino de sempre, o identificador do app de verdade; fora dele, um próprio daquele lugar,
# para um ensaio não ler o Chaveiro nem a cópia do app instalado.
identificador_do_app() {
  local proprio
  proprio="$(identificador_deste_destino)"
  echo "${proprio%.teste}"
}

agente_instalado() { echo "$agentes/$(identificador_do_app).servico.plist"; }

# O recibo é desta instalação e o app que está lá é o que ela pôs.
exigir_instalacao() {
  [ -f "$recibo" ] && [[ "$(do_recibo tipo)" =~ ^(ambiente|publicado)$ ]] ||
    parar_com "Não há instalação em $dados."
  [ "$(do_recibo app)" = "$app" ] || parar_com "O recibo é de outra instalação, em $(do_recibo app)."
  [ ! -e "$app" ] || [ "$(cat "$app/Contents/Resources/recibo" 2>/dev/null)" = "$(do_recibo valor)" ] ||
    parar_com "O app em $app não bate com o recibo: não é o que este script instalou."
}

desligar_o_inicio() {
  local instalado
  instalado="$(agente_instalado)"
  [ -f "$instalado" ] || return 0
  # Com outra pasta de agentes, é prova: o launchd de quem usa o Mac não é chamado.
  [ -n "${PASTA_DE_AGENTES:-}" ] || launchctl bootout "gui/$(id -u)" "$instalado" 2>/dev/null || true
  rm -f "$instalado"
}

# O PATH de quem liga o serviço: o do Homebrew, a pasta do docker e as do sistema. Nada do resto do
# terminal de quem instala, que pode ter pasta temporária. PASTA_DO_HOMEBREW é para prova.
caminho_do_servico() {
  local docker caminho programa
  docker="$(command -v docker)" || parar_com "O docker não foi achado. Instale o Docker Desktop."
  caminho="${PASTA_DO_HOMEBREW:-/opt/homebrew/bin}:$(dirname "$docker"):/usr/bin:/bin:/usr/sbin:/sbin"
  for programa in node pnpm docker; do
    PATH="$caminho" command -v "$programa" >/dev/null ||
      parar_com "O $programa não está em $caminho. Instale-o pelo Homebrew."
  done
  echo "$caminho"
}

# O app recusa resposta a que falta um campo que ele conhece: o serviço não pode ser mais antigo.
# Sem poder comparar, para: só a opção segue. Argumentos: origem, commit deste app, opção.
exigir_servico_publicado() {
  local resposta no_ar
  resposta="$(curl -fsS -m 30 "$1/api/saude")" ||
    parar_com "O serviço não respondeu em $1. Confira o endereço e a internet."
  [ "$(plutil -extract servico raw -o - - <<<"$resposta" 2>/dev/null)" = ok ] ||
    parar_com "O que respondeu em $1 não é este serviço."
  no_ar="$(plutil -extract versao raw -o - - <<<"$resposta" 2>/dev/null)" || no_ar=""
  if [[ "$no_ar" =~ ^[0-9a-f]{7,40}$ ]] && git -C "$raiz" cat-file -e "$no_ar^{commit}" 2>/dev/null; then
    if git -C "$raiz" merge-base --is-ancestor "$2" "$no_ar" ||
      git -C "$raiz" diff --quiet "$no_ar" "$2" -- apps/web modules packages contracts; then
      return 0
    fi
    ! git -C "$raiz" merge-base --is-ancestor "$no_ar" "$2" ||
      parar_com "O serviço publicado é de antes deste app (versão $no_ar). Publique primeiro e rode de novo."
  fi
  [ "${3:-}" = --sem-conferir-versao ] ||
    parar_com "Não dá para comparar o serviço (versão ${no_ar:-não dita}) com este app. Confira que o publicado está em dia e rode de novo com --sem-conferir-versao."
  echo "Seguindo sem conferir a versão do serviço (${no_ar:-não dita}), a pedido."
}

# Há acesso guardado para o serviço publicado? Só os atributos do item: não lê o acesso nem faz o
# macOS pedir senha. O nome é o que o DadosDoServico dá. Argumentos: origem, identificador do app.
ja_entrou() {
  local host marca
  host="${1#https://}"
  marca="$(printf 'servico\000%s' "${host%:443}" | shasum -a 256 | cut -c1-16)"
  security find-generic-password -s "$2.sessao.$marca" -a sessao >/dev/null 2>&1
}

# A pasta do ambiente pode estar em dia e a compilação no ar, não: quem vale é o que o serviço
# responde. Argumentos: origem, commit deste app, pasta do ambiente.
exigir_versao_no_ar() {
  local resposta no_ar
  resposta="$(curl -fsS -m 15 "$1/api/saude")" ||
    parar_com "O ambiente não respondeu em $1. Ligue-o (pnpm uso:subir) e rode de novo."
  no_ar="$(plutil -extract versao raw -o - - <<<"$resposta" 2>/dev/null)" || no_ar=""
  [[ "$no_ar" =~ ^[0-9a-f]{40}$ ]] && git -C "$3" merge-base --is-ancestor "$2" "$no_ar" 2>/dev/null ||
    parar_com "O serviço no ar é de antes deste app (versão: ${no_ar:-não dita}). Rode pnpm uso:atualizar no ambiente e tente de novo."
}

# O que liga o serviço, com um clique ou ao iniciar o Mac. Chama o node direto: pelo pnpm, ele
# poderia instalar pacotes sozinho na hora de entrar no Mac. Argumentos: arquivo, ambiente, PATH.
escrever_ligar() {
  {
    echo '#!/bin/bash'
    echo '# Gerado por instalar-no-ambiente.sh. Abre o Docker, espera e sobe o serviço deste Mac.'
    echo '[ "$(id -u)" -ne 0 ] || { echo "Rode sem sudo."; exit 1; }'
    printf 'export PATH=%q\n' "$3"
    [ "${USO_PROVA:-}" != 1 ] || printf 'export USO_PROVA=1 USO_PASTA=%q\n' "$USO_PASTA"
    printf 'cd %q || exit 1\n' "$2"
    cat <<'FIM'
if ! docker info >/dev/null 2>&1; then
  echo "Abrindo o Docker…"
  open -g -a Docker
  for _ in $(seq 1 90); do
    docker info >/dev/null 2>&1 && break
    sleep 2
  done
fi
docker info >/dev/null 2>&1 || { echo "O Docker não respondeu. Abra o Docker e tente de novo."; exit 1; }
node infra/uso/comandos.ts subir
FIM
  } >"$1"
}
