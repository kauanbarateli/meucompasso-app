#!/usr/bin/env bash
# Tira o app que instalar-no-ambiente.sh ou instalar-publicado.sh pôs, o atalho e o início automático. O ambiente de uso, o
# banco, a conta e o app de teste ficam como estão. DESTINO e DADOS: os mesmos da instalação.
#
#   remover-do-ambiente.sh           diz o que fazer antes e não muda nada
#   remover-do-ambiente.sh --ja-sai  remove
set -euo pipefail
. "$(dirname "$0")/comum-ambiente.sh"

[ $# -eq 0 ] || [ "$*" = --ja-sai ] ||
  { echo "Uso: remover-do-ambiente.sh [--ja-sai]" >&2; exit 64; }
exigir_instalacao
if [ $# -eq 0 ]; then
  cat <<FIM
Antes de remover, saia da conta no app: menu do app, "Sair da conta…", e feche-o. Sair encerra este
Mac na conta e apaga do Chaveiro o acesso e a chave da cópia.

Sem sair antes, ficam no Chaveiro o acesso e a chave da cópia (itens que começam por
"$(do_recibo identificador).sessao" e por "$(do_recibo identificador).dados"), e este Mac continua na lista de aparelhos da conta até você
trocar a senha ou passarem 30 dias sem contato. Essa lista ainda não tem tela: aparece na cópia dos
dados. De um jeito ou de outro, o número de instalação deste Mac continua no Chaveiro.

Nada foi feito. Depois de sair, rode: bash apps/mac/scripts/remover-do-ambiente.sh --ja-sai
FIM
  exit 0
fi
exigir_app_fechado
trancar
trap destrancar EXIT
identificador="$(do_recibo identificador)"
desligar_o_inicio
rm -rf "$app" "$novo" "$anterior"
# Só o atalho que aponta para esta instalação.
if [ -f "$atalho" ] && grep -qF "$(printf '%q' "$dados/ligar.sh")" "$atalho"; then rm -f "$atalho"; fi
rm -rf "$dados/montagem"
rm -f "$recibo" "$recibo.novo" "$dados/ligar.sh" "$dados/ligar.log" "$dados/inicio.plist" "$registro"
rmdir "$dados" 2>/dev/null || true

echo "Removido: o app, o atalho e o início automático."
echo "Ficam: o ambiente, o banco e a conta. A cópia e o acesso guardados por este Mac continuam em"
echo "$HOME/Library/Containers/$identificador, que só o macOS apaga por inteiro."
