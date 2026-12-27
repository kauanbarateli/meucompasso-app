#!/usr/bin/env bash
# Faz o pacote de instalação: uma imagem de disco com o app e o atalho de Aplicativos.
#
#   empacotar.sh <app> <pacote.dmg>
#
#   IDENTIDADE_DE_ASSINATURA  assina também o pacote; ver assinar.sh
set -euo pipefail

app="$1" pacote="$2"
[ -d "$app" ] || { echo "Não há app em $app." >&2; exit 64; }
pasta="$(mktemp -d)"
trap 'rm -rf "$pasta"' EXIT
cp -R "$app" "$pasta/"
ln -s /Applications "$pasta/Applications"
hdiutil create -quiet -volname "$(basename "$app" .app)" -srcfolder "$pasta" -ov -format UDZO "$pacote"
quem="${IDENTIDADE_DE_ASSINATURA:--}"
[ "$quem" = "-" ] || codesign --force --sign "$quem" --timestamp "$pacote"
echo "$pacote"
