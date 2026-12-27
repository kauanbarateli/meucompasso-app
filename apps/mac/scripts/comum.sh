# Lido por instalar.sh, remover.sh, abrir.sh e situacao.sh.
#
# Uma regra: só se mexe no que o recibo desta instalação diz que é dela. O recibo fica na pasta
# de dados do app de teste, e o mesmo valor fica dentro do app.
#
#   DESTINO=pasta  onde o app fica, no lugar de ~/Applications
#   DADOS=pasta    onde ficam o recibo, os segredos locais e o registro do serviço
raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd -P)"
ler() { plutil -extract "$2" raw -o - "$1"; }
identidade="$raiz/apps/mac/identidade.json"
arquivo="$(ler "$identidade" arquivo)-teste"
identificador_base="$(ler "$identidade" identificador)"
destino_padrao="$HOME/Applications"
destino="${DESTINO:-$destino_padrao}"
destino="${destino%/}"
dados="${DADOS:-$HOME/Library/Application Support/$(ler "$identidade" pastaDeDados)-teste}"
dados="${dados%/}"
app="$destino/$arquivo.app"
recibo="$dados/recibo.plist"
# O serviço instalado roda daqui, e não da cópia do repositório.
versoes="$dados/versoes"
registro="$dados/falha.log"
copias="$dados/copias"
# Existe enquanto uma versão nova está entrando: diz como desfazer a que não fechou o recibo e,
# começada a migração, onde está a cópia de antes dela. Sai por último.
troca="$dados/troca.plist"
# Ao lado da pasta de dados, e não dentro: existe antes dela e depois.
trava="$dados.trava"
novo="$destino/.$arquivo.novo" anterior="$destino/.$arquivo.anterior"

parar_com() {
  echo "$1 Nada foi feito." >&2
  exit 1
}

sistema_do_mac() { sw_vers -productVersion; }
# Vale também num terminal traduzido, em que `uname` diria Intel.
tem_chip_apple() { [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; }

# O mínimo é o de identidade.json, que vai no app. Abaixo dele, o motivo e nada é tocado.
exigir_sistema() {
  local minimo atual
  minimo="$(ler "$identidade" sistemaMinimo)"
  atual="$(sistema_do_mac)"
  tem_chip_apple || parar_com "Este app precisa de um Mac com chip Apple (M1 ou posterior)."
  [ "$(printf '%s\n%s\n' "$minimo" "$atual" | sort -t. -k1,1n -k2,2n -k3,3n | head -n 1)" = "$minimo" ] ||
    parar_com "Este app precisa do macOS $minimo ou mais novo, e este Mac está no $atual."
}

# Numa instalação que já existe, os scripts rodam node desta cópia antes de qualquer pnpm, que é
# quem instalaria as dependências sozinho.
exigir_dependencias() {
  [ -d "$raiz/node_modules" ] ||
    parar_com "Esta cópia do repositório está sem as dependências. Rode nela: (cd \"$raiz\" && pnpm install)."
}

# Vazio também quando o campo não existe.
do_recibo() { ler "$recibo" "$1" 2>/dev/null || true; }

# O caminho físico do que já existe, com o resto como foi escrito: o mesmo antes e depois de criar.
lugar_real() {
  local caminho="$1" resto=""
  while [ ! -d "$caminho" ] && [ "$caminho" != "$(dirname "$caminho")" ]; do
    resto="/$(basename "$caminho")$resto"
    caminho="$(dirname "$caminho")"
  done
  printf '%s%s\n' "$(cd "$caminho" && pwd -P)" "$resto"
}

# É pelo identificador que o macOS separa contêiner, preferências e chaveiro. Fora do destino
# padrão, cada lugar tem o seu, tirado do caminho: remover um não apaga os dados de outro.
identificador_deste_destino() {
  local lugar
  lugar="$(lugar_real "$destino")"
  if [ "$destino" -ef "$destino_padrao" ] || [ "$lugar" = "$(lugar_real "$destino_padrao")" ]; then
    echo "$identificador_base.teste"
  else
    echo "$identificador_base.x$(printf '%s' "$lugar" | shasum -a 256 | cut -c1-12).teste"
  fi
}

# O motivo pelo qual o recibo não serve para agir, ou vazio. Vazio nunca é igual a vazio.
problema_nos_campos() {
  local campo identificador
  for campo in valor app porta portaDoBanco projeto; do
    [ -n "$(do_recibo "$campo")" ] || { echo "O recibo está ilegível: falta $campo."; return; }
  done
  identificador="$(do_recibo identificador)"
  case "$identificador" in
    "")
      echo "O recibo é de uma versão antiga deste script e não diz o identificador do app." \
        "Remova essa instalação com a cópia que a criou: bash $(do_recibo copia)/apps/mac/scripts/remover.sh." ;;
    "$identificador_base.teste" | "$identificador_base".x*.teste) ;;
    *) echo "O recibo está ilegível: $identificador não é identificador de app de teste." ;;
  esac
}

# Vazio quando o app é o que o recibo descreve; senão, o motivo.
problema_do_recibo() {
  local outro problema
  problema="$(problema_nos_campos)"
  [ -z "$problema" ] || { echo "$problema"; return; }
  outro="$(do_recibo app)"
  if [ "$outro" != "$app" ]; then
    echo "O recibo é de outra instalação, em $outro."
  elif [ ! -e "$app" ] && [ -n "$(do_recibo removido)" ]; then
    echo "O app foi removido, e o banco e as tarefas ficaram. Para instalar de novo: instalar.sh."
  elif [ ! -e "$app" ]; then
    echo "O recibo diz que o app está em $app, e ele não está lá."
  elif [ "$(ler "$app/Contents/Info.plist" CFBundleIdentifier 2>/dev/null)" != "$(do_recibo identificador)" ] ||
    [ "$(cat "$app/Contents/Resources/recibo" 2>/dev/null)" != "$(do_recibo valor)" ]; then
    echo "O app em $app não bate com o recibo: não é o que este script instalou."
  fi
}

exigir_recibo() {
  if [ ! -f "$recibo" ]; then
    [ -e "$app" ] && parar_com "Há um app em $app que não foi instalado por este script."
    parar_com "Não há recibo de instalação em $dados."
  fi
  local problema
  problema="$(problema_do_recibo)"
  [ -z "$problema" ] || parar_com "$problema"
}

# Este script não cria link no destino: um que esteja lá, quebrado ou não, fica onde está.
exigir_destino_sem_link() {
  if [ -L "$app" ]; then parar_com "Há um link em $app, que este script não cria."; fi
  if [ -L "$destino" ] && [ ! -e "$destino" ]; then
    parar_com "O destino $destino é um link para um lugar que não existe."
  fi
}

# O recibo é desta instalação, está inteiro e o que falta é o app.
recibo_sem_app() {
  [ -f "$recibo" ] && [ -z "$(problema_nos_campos)" ] && [ "$(do_recibo app)" = "$app" ] &&
    [ ! -e "$app" ] && [ ! -L "$app" ]
}

# Uma primeira instalação cortada no meio nunca teve versão: não há nada da pessoa nela.
instalacao_pela_metade() {
  [ -f "$recibo" ] && [ -z "$(problema_nos_campos)" ] && [ "$(do_recibo app)" = "$app" ] &&
    [ -z "$(do_recibo versao)" ] &&
    { recibo_sem_app || [ "$(cat "$app/Contents/Resources/recibo" 2>/dev/null)" = "$(do_recibo valor)" ]; }
}

exigir_app_fechado() {
  if pgrep -f "$app/Contents/MacOS/" >/dev/null; then
    parar_com "Feche o app antes."
  fi
}

exigir_docker() {
  docker info >/dev/null 2>&1 || parar_com "O Docker não está respondendo. Abra o Docker e rode de novo."
}

# O número de um processo é reusado: ele só é o serviço com o mesmo comando e o mesmo início.
dizer_do_processo() { LC_ALL=C TZ=UTC0 ps -o "$2=" -p "$1" 2>/dev/null | sed 's/ *$//' || true; }

# O processo roda de dentro daquela pasta.
roda_de() {
  local pasta
  [ -d "$2" ] && pasta="$(cd "$2" && pwd -P)/" || return 1
  lsof -a -p "$1" -d cwd -Fn 2>/dev/null | grep -qF "n$pasta"
}

servico_e_o_mesmo() {
  local pid comando
  pid="$(do_recibo processo)"
  # O início não muda enquanto o processo vive: processo que já saiu não diz nada.
  [ -n "$pid" ] && [ -n "$(do_recibo inicio)" ] &&
    [ "$(dizer_do_processo "$pid" lstart)" = "$(do_recibo inicio)" ] || return 1
  comando="$(do_recibo comando)"
  if [ -n "$comando" ]; then
    [ "$(dizer_do_processo "$pid" command)" = "$comando" ]
  else
    # Recém-nascido, que ainda não respondeu: o comando dele ainda muda, a pasta não.
    roda_de "$pid" "$versoes/$(do_recibo versao)"
  fi
}

rodando() { [ -n "$(dizer_do_processo "$1" stat | grep -v '^Z')" ]; }

# Encerra um processo sem esperar para sempre: TERM, até dez segundos, e KILL só depois de
# conferir de novo que o número ainda é do mesmo processo, com o mesmo comando e o mesmo início.
encerrar() {
  local pid="$1" comando inicio vez
  comando="$(dizer_do_processo "$pid" command)"
  inicio="$(dizer_do_processo "$pid" lstart)"
  kill "$pid" 2>/dev/null || true
  for vez in $(seq 1 170); do
    rodando "$pid" || return 0
    sleep 0.05
  done
  [ "$(dizer_do_processo "$pid" command)" = "$comando" ] &&
    [ "$(dizer_do_processo "$pid" lstart)" = "$inicio" ] || return 0
  kill -KILL "$pid" 2>/dev/null || true
  for vez in $(seq 1 85); do
    rodando "$pid" || return 0
    sleep 0.05
  done
  echo "O serviço desta instalação, o processo $pid, não saiu nem forçado." \
    "Encerre-o no Monitor de Atividade e rode de novo." >&2
  return 1
}

parar_servico() {
  local pid
  pid="$(do_recibo processo)"
  if servico_e_o_mesmo; then
    encerrar "$pid"
  elif [ -n "$pid" ] && [ -n "$(dizer_do_processo "$pid" command)" ]; then
    echo "O processo $pid já não é o serviço desta instalação: fica como está."
  fi
}

porta_livre() { ! lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

# Um comando sobre o banco desta instalação, e de nenhuma outra.
banco() {
  (cd "$raiz" && BANCO_PROJETO="$(do_recibo projeto)" BANCO_PORTA="$(do_recibo portaDoBanco)" \
    BANCO_RAIZ="$dados" BANCO_OPERACAO="${execucao:-}" BANCO_TRAVA="$trava" \
    node infra/banco/app-de-teste.ts "$@")
}

# Troca vários campos do recibo de uma vez: ou entram todos, ou nenhum.
gravar_recibo() {
  local par
  cp "$recibo" "$recibo.novo"
  for par in "$@"; do plutil -replace "${par%%=*}" -string "${par#*=}" "$recibo.novo"; done
  mv "$recibo.novo" "$recibo"
}

# Sobe uma versão guardada e espera responder: endereço do banco, versão e porta. O número do
# processo fica em servico_ligado e, com um quarto argumento, no recibo assim que nasce.
subir_versao() {
  local origem="http://127.0.0.1:$3" vez
  porta_livre "$3" || { echo "A porta $3 está ocupada por outro programa." >&2; return 1; }
  # Continua no ar depois deste comando: não herda nada que quem chamou deixou aberto.
  (
    cd "$versoes/$2/apps/web"
    for fd in 3 4 5 6 7 8 9; do eval "exec $fd>&-"; done
    # shellcheck disable=SC1091
    . "$dados/segredos"
    export BANCO_SERVICO_URL="$1" APP_ORIGEM="$origem" SESSAO_SEGREDO RECIBO_CHAVE
    export NODE_ENV=production HOSTNAME=127.0.0.1 PORT="$3" NEXT_TELEMETRY_DISABLED=1
    # Em sessão própria, para o Ctrl-C e o Terminal fechado de quem chamou não o alcançarem. E
    # com os sinais no padrão: nascido durante a arrumação de uma falha, herdaria todos ignorados
    # e não sairia com TERM. O perl só faz isso e se troca pelo servidor, com o mesmo número.
    # Pelo caminho inteiro: com a linha curta, o título do Next sai cortado e o ambiente, com
    # os segredos, aparece no ps.
    exec /usr/bin/perl -e 'use POSIX (); POSIX::setsid() > 0 or die "setsid: $!\n";
      $SIG{$_} = "DEFAULT" for qw(INT TERM HUP PIPE); exec @ARGV or die "exec: $!\n"' \
      node "$versoes/$2/apps/web/server.js"
  ) </dev/null >"$dados/servico.log" 2>&1 &
  servico_ligado="$!"
  [ -z "${4:-}" ] || gravar_recibo "processo=$servico_ligado" "comando=" \
    "inicio=$(dizer_do_processo "$servico_ligado" lstart)"
  for vez in $(seq 1 340); do
    curl -fsS -o /dev/null "$origem/entrar" 2>/dev/null && return 0
    kill -0 "$servico_ligado" 2>/dev/null || break
    sleep 0.05
  done
  echo "O serviço não subiu. Veja $dados/servico.log." >&2
  return 1
}

# Encerra o que este script acabou de subir, e só volta quando a porta está livre.
# Entra e lê pelo serviço, como o app faria, com a versão do app instalado. Com "--gravar", cria
# uma tarefa: só sobre cópia descartável do banco.
conferir_servico() {
  local versao
  versao="$(ler "$app/Contents/Info.plist" CFBundleShortVersionString 2>/dev/null || true)"
  node "$raiz/infra/banco/conferir-servico.ts" "$1" "$dados/conta.json" \
    "${versao:-$(ler "$identidade" versao)}" ${2:+"$2"}
}

encerrar_ligado() {
  [ -n "$servico_ligado" ] || return 0
  encerrar "$servico_ligado" || return 1
  servico_ligado=""
}

# O serviço na porta de verdade: entra no recibo ao nascer, e o comando dele, ao responder.
ligar_servico() {
  subir_versao "$1" "$2" "$3" anotar || return 1
  gravar_recibo "comando=$(dizer_do_processo "$servico_ligado" command)"
}

endereco_do_banco() { banco "$@" | sed -n 's/^Serviço: //p'; }

# Todo processo que roda de dentro daquela versão, anotado ou não: o título que o Next dá ao
# processo não diz a pasta, mas a pasta de trabalho diz.
parar_versao() {
  local pasta="$versoes/$1" pid
  [ -n "$1" ] && [ -d "$pasta" ] || return 0
  pasta="$(cd "$pasta" && pwd -P)/"
  for pid in $( (lsof -a -d cwd -Fpn 2>/dev/null || true) |
    awk -v pasta="$pasta" '/^p/{pid=substr($0,2)} /^n/{ if (index(substr($0,2) "/", pasta) == 1) print pid }'); do
    encerrar "$pid" || return 1
  done
}

# O recibo é desta instalação e está inteiro.
recibo_valido() {
  [ -f "$recibo" ] && [ -z "$(problema_nos_campos)" ] && [ "$(do_recibo app)" = "$app" ]
}

# A migração começou e o recibo não chegou à versão nova: o banco pode estar em qualquer das
# duas, e só instalar.sh termina.
migracao_pela_metade() {
  recibo_valido && [ -f "$troca" ] && [ -n "$(ler "$troca" copia 2>/dev/null || true)" ] &&
    [ "$(do_recibo versao)" != "$(ler "$troca" versao)" ]
}

# Antes de qualquer operação: tira o serviço que o recibo não reconhece e, se uma atualização foi
# cortada sem aviso (Mac desligado, processo morto), volta o app e o que ela subiu para.
recuperar_troca() {
  recibo_valido || return 0
  # O app novo que não chegou a entrar não é de ninguém.
  rm -rf "$novo"
  # Um serviço da versão instalada que o recibo não descreve, deixado por um corte.
  servico_e_o_mesmo || parar_versao "$(do_recibo versao)"
  [ -f "$troca" ] || return 0
  local nova
  nova="$(ler "$troca" versao)"
  if [ "$(do_recibo versao)" != "$nova" ]; then
    if migracao_pela_metade; then
      echo "A atualização anterior parou no meio da migração."
    else
      echo "A atualização anterior foi cortada no meio: volta o que havia antes dela."
    fi
    parar_versao "$nova"
    if [ -e "$anterior" ]; then
      rm -rf "$app"
      mv "$anterior" "$app"
    elif [ -n "$(ler "$troca" semApp 2>/dev/null || true)" ] &&
      [ "$(cat "$app/Contents/Resources/recibo" 2>/dev/null)" = "$(do_recibo valor)" ]; then
      rm -rf "$app"
    fi
    rm -rf "${versoes:?}/$nova"
    # Com migração a terminar, o diário fica: é dele que instalar.sh tira a cópia.
    if migracao_pela_metade; then return 0; fi
  fi
  rm -rf "$anterior"
  rm -f "$troca" "$troca.novo"
}

# Uma operação por vez nesta instalação. A trava diz de quem é, pelo número e pelo início do
# processo: se o dono morreu, ela é de quem chegar. Conferir e tomar é um passo só, que o núcleo
# serializa num descritor e solta sozinho.
trancar() {
  local pid="" inicio=""
  mkdir -p "$(dirname "$trava")"
  exec 9>>"$trava"
  /usr/bin/perl -e 'open(my $f, ">>&=", 9) or die "trava: $!\n"; flock($f, 2) or die "trava: $!\n"'
  read -r pid inicio <"$trava" || true
  if [ -n "$inicio" ] && [ "$pid" != "$$" ] && [ "$(dizer_do_processo "$pid" lstart)" = "$inicio" ]; then
    exec 9>&-
    parar_com "Outra operação nesta instalação está rodando, no processo $pid. Espere terminar."
  fi
  # É também como o banco reconhece quem pode apagar e renomear nele.
  execucao="$$ $(dizer_do_processo "$$" lstart)"
  printf '%s\n' "$execucao" >"$trava"
  exec 9>&-
}

destrancar() {
  [ "$(cut -d' ' -f1 "$trava" 2>/dev/null)" != "$$" ] || : >"$trava"
}

# Para restaurar à mão. Vale também com o banco ausente.
comando_para_restaurar() {
  echo "docker exec -i $(do_recibo projeto)-banco-1 pg_restore -U postgres --clean --if-exists" \
    "--create --exit-on-error -d postgres < \"$1\""
}
