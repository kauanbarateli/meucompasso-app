#!/bin/bash
# Montagem independente. Nunca instala nem substitui um aplicativo.
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$root"
target="$1"
build="$2"
mode="$3"
[[ "$target" = /* && "$build" =~ ^[1-9][0-9]*$ ]] || exit 64
name="$(plutil -extract name raw produto.json)"
id="br.$(printf '%s' "$name" | tr '[:upper:]' '[:lower:]').mac"
# O nome de vitrine pode mudar. A identidade deste diretório não pode segui-lo por acidente.
[[ $(printf %s "$id" | shasum -a 256 | cut -d' ' -f1) = 5b2a197b8579e8a511d59218caec966becd473627b04d7fe3eaf7963a68b0cff ]] ||
  { echo "Identidade local inesperada. Confira a marca e preserve o identificador." >&2; exit 1; }
flags=(-c release --arch arm64 --package-path apps/mac --scratch-path "$target/build-$mode" --jobs 3)
case "$mode" in
  release) ;;
  prova) [[ "$GITHUB_ACTIONS" == true && "$RUNNER_OS" == macOS ]] || exit 64
         flags+=(-Xswiftc -DPROVA_LOCAL)
         id="$id.prova" ;;
  *) exit 64 ;;
esac
app="$target/$mode/$name.app"
[[ ! -e "$app" ]] || exit 73
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/pt-BR.lproj"
swift build "${flags[@]}" --product AppLocal
bin="$(swift build "${flags[@]}" --show-bin-path)/AppLocal"
cp "$bin" "$app/Contents/MacOS/AppLocal"
if [[ $mode = prova ]]; then
  cp apps/mac/local/Provas/check.js apps/mac/local/Provas/clickup.js "$app/Contents/Resources/"
  if [[ -f "$target/roteiro/photos.js" ]]; then
    if [[ -e "$target/catalogo.jpg" ]]; then
      cp "$target/catalogo.jpg" "$app/Contents/Resources/"
    fi
    cp "$target/roteiro/photos.js" "$target/sintetica.jpg" "$app/Contents/Resources/"
  fi
  if [[ -f "$target/roteiro/note-area.js" ]]; then
    cp "$target/roteiro/note-area.js" "$app/Contents/Resources/"
  fi
fi
cp -R dist/mac/local "$app/Contents/Resources/pagina"
icons=$(mktemp -d "$target/icon.XXXXXX")
mkdir "$icons/icone.iconset"
sourceImage="apps/web/public/$(plutil -extract brand.icon raw produto.json)"
for size in 16 32 128 256 512; do
  for scale in 1 2; do
    px=$((size*scale))
    suffix=""
    if [[ $scale = 2 ]]; then suffix="@2x"; fi
    sips -z "$px" "$px" "${sourceImage%.svg}.png" \
      --out "$icons/icone.iconset/icon_${size}x$size$suffix.png" >/dev/null
  done
done
iconutil -c icns -o "$app/Contents/Resources/icone.icns" "$icons/icone.iconset"
plist="$app/Contents/Info.plist"
plutil -create xml1 "$plist"
putText() { plutil -insert "$1" -string "$2" "$plist"; }
putText CFBundleIdentifier "$id"
putText CFBundleExecutable AppLocal
putText CFBundleName "$name"
putText CFBundleDisplayName "$name"
putText CFBundlePackageType APPL
putText CFBundleVersion "$build"
putText CFBundleShortVersionString "0.1.$build"
putText CFBundleIconFile icone
putText CFBundleDevelopmentRegion pt-BR
putText LSMinimumSystemVersion 13.3
plutil -insert NSHighResolutionCapable -bool YES "$plist"
if [[ "$mode" == prova ]]; then
  plutil -insert CFBundleDocumentTypes -json '[{"CFBundleTypeRole":"Editor","LSHandlerRank":"Alternate","LSItemContentTypes":["public.folder"]}]' "$plist"
fi
plutil -lint "$plist"
IDENTIDADE_DE_ASSINATURA=- bash apps/mac/scripts/assinar.sh "$app" "$id" apps/mac/local/janela.plist
