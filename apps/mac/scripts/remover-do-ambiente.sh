#!/usr/bin/env bash
# Tira o app que instalar-no-ambiente.sh pôs, o atalho e o início automático. O ambiente de uso, o
# banco, a conta e o app de teste ficam como estão. DESTINO e DADOS: os mesmos da instalação.
set -euo pipefail
. "$(dirname "$0")/comum-ambiente.sh"

[ $# -eq 0 ] || { echo "Uso: remover-do-ambiente.sh" >&2; exit 64; }
exigir_instalacao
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
