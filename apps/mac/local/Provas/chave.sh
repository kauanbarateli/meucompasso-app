#!/bin/bash
set -euo pipefail
trap 'echo "falha na linha $LINENO" >&2' ERR
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_OS:-} == macOS ]] || exit 64
dir=$(mktemp -d "$RUNNER_TEMP/chave.XXXXXX")
id="br.prova.chave.$(uuidgen)"
app="$dir/Probe.app"
for v in 1 2; do
  mkdir -p "$app/Contents/MacOS"
  cat > "$app/Contents/Info.plist" <<PLIST
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$id</string>
<key>CFBundleExecutable</key><string>Probe</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>$v</string>
</dict></plist>
PLIST
  swiftc -D "$([ "$v" = 1 ] && echo FIRST || echo SECOND)" \
    Packages/Acesso/Sources/Cofre.swift local/Provas/Chave/main.swift -o "$app/Contents/MacOS/Probe" 2>"$dir/build.log" ||
    { grep 'error:' "$dir/build.log" | head -2; exit 1; }
  IDENTIDADE_DE_ASSINATURA=- bash scripts/assinar.sh "$app" "$id" local/sandbox.plist 2>"$dir/sign.log" ||
    { head -2 "$dir/sign.log"; exit 1; }
  codesign --display --verbose=4 "$app" 2>"$dir/identity"
  grep '^CDHash=' "$dir/identity" >> "$dir/hashes" || { echo "v$v sem CDHash"; exit 70; }
  if [ "$v" = 1 ]; then
    "$app/Contents/MacOS/Probe" write
    "$app/Contents/MacOS/Probe" read
    mv "$app" "$dir/Anterior.app"
  else
    [[ $(sort -u "$dir/hashes" | wc -l) -eq 2 ]]
    "$app/Contents/MacOS/Probe" read
  fi
done
