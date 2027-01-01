#!/bin/bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == macOS ]] || exit 64
dir=$(mktemp -d "$RUNNER_TEMP/pasta.XXXXXX")
id="br.prova.pasta.$(uuidgen)"
app="$dir/Probe.app"
folder="$dir/Notas"
mkdir "$folder"
printf '# Maré' > "$folder/Mar.md"
cp local/janela.plist "$dir/rights.plist"
for right in files.user-selected.read-write files.bookmarks.app-scope; do
  /usr/libexec/PlistBuddy -c "Add :com.apple.security.$right bool true" "$dir/rights.plist"
done
for v in 1 2; do
  mkdir -p "$app/Contents/MacOS"
  cat > "$app/Contents/Info.plist" <<PLIST
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$id</string>
<key>CFBundleExecutable</key><string>Probe</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>$v</string>
<key>CFBundleDocumentTypes</key><array><dict>
<key>CFBundleTypeRole</key><string>Editor</string>
<key>LSHandlerRank</key><string>Alternate</string>
<key>LSItemContentTypes</key><array><string>public.folder</string></array>
</dict></array></dict></plist>
PLIST
  bin="$app/Contents/MacOS/Probe"
  swiftc -swift-version 6 -parse-as-library -D "$([ "$v" = 1 ] && echo FIRST || echo SECOND)" local/Provas/Pasta/main.swift -o "$bin" 2>"$dir/build.log" ||
    { grep 'swift:.*error:' "$dir/build.log" | head -3; exit 1; }
  IDENTIDADE_DE_ASSINATURA=- bash scripts/assinar.sh "$app" "$id" "$dir/rights.plist" 2>"$dir/sign.log" ||
    { head -2 "$dir/sign.log"; exit 1; }
  codesign --display --verbose=4 "$app" 2>"$dir/identity"
  grep '^CDHash=' "$dir/identity" >> "$dir/hashes"
  if [[ $v = 1 ]]; then
    "$bin" control "$folder" || { echo "controle:$?"; exit 1; }
    echo "controle negado"
    if "$bin" select "$folder"; then echo "painel OK"
    else
      echo "painel:$?"
      open -W -n -a "$app" "$folder"
      [[ -f "$folder/Escolhida.md" ]] || { echo "sem concessão"; exit 1; }
      echo "concessão Abrir Com"
    fi
    "$bin" read || { echo "v1:$?"; exit 1; }
    echo "v1 OK"
    mv "$app" "$dir/Anterior.app"
  else
    [[ $(sort -u "$dir/hashes" | wc -l) -eq 2 ]]
    "$bin" read || { echo "v2:$?"; exit 1; }
    echo "v2 OK"
  fi
done
