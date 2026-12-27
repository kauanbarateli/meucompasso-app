# Lido por instalar-no-ambiente.sh, remover-do-ambiente.sh e inicio.sh: o app de verdade, ligado
# ao ambiente de uso deste Mac (infra/uso). Nada aqui toca o banco do ambiente nem o app de teste.
#
#   DESTINO=pasta  onde o app fica, no lugar de ~/Applications
#   DADOS=pasta    onde ficam o recibo e o que liga o serviço
. "$(dirname "${BASH_SOURCE[0]}")/comum.sh"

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
  [ -f "$recibo" ] && [ "$(do_recibo tipo)" = ambiente ] || parar_com "Não há instalação em $dados."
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
