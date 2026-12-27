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
# Quem abre a imagem de disco lê o requisito antes de arrastar. Abaixo dele o macOS recusa abrir.
minimo="$(plutil -extract LSMinimumSystemVersion raw -o - "$app/Contents/Info.plist")"
printf '%s\n' "Precisa do macOS $minimo ou mais novo, em Mac com chip Apple (M1 ou posterior)." \
  "Num sistema mais antigo, o macOS não abre o app: atualize o sistema em Atualização de Software." \
  >"$pasta/Requisitos.txt"
hdiutil create -quiet -volname "$(basename "$app" .app)" -srcfolder "$pasta" -ov -format UDZO "$pacote"
quem="${IDENTIDADE_DE_ASSINATURA:--}"
[ "$quem" = "-" ] || codesign --force --sign "$quem" --timestamp "$pacote"
echo "$pacote"
