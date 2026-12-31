#!/bin/bash
set -eu
: "${ENSAIO_DIR:?Informe uma pasta temporária para o ensaio}"
: "${SQLITE3MC_DIR:?Informe a pasta deps/sqlite3 do pacote obtido do registro npm}"
: "${DEVELOPER_DIR:?Informe o diretório Developer do Xcode}"
fonte="$(cd "$(dirname "$0")" && pwd)"
esperado=73e7633632a58234aa9d01e88f16306f35ba4ea81b64a16a306b303e04624a49
obtido="$(shasum -a 256 "$SQLITE3MC_DIR/sqlite3.c" | awk '{print $1}')"
[ "$obtido" = "$esperado" ] || { echo 'SHA-256 do sqlite3.c difere da versão fixada' >&2; exit 1; }
base="$ENSAIO_DIR/Ensaio.app/Contents"
mkdir -p "$base/MacOS" "$base/Resources"
cat > "$base/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleExecutable</key><string>Ensaio</string><key>CFBundleIdentifier</key><string>invalid.exemplo.ensaio.pr01</string><key>CFBundleName</key><string>Ensaio</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleVersion</key><string>1</string><key>LSMinimumSystemVersion</key><string>13.3</string><key>LSUIElement</key><true/></dict></plist>
PLIST
cat > "$ENSAIO_DIR/entitlements.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>com.apple.security.app-sandbox</key><true/><key>com.apple.security.network.client</key><true/></dict></plist>
PLIST
python3 - "$base/Resources/tarefas.sqlite" <<'PY'
import sqlite3, sys
with sqlite3.connect(sys.argv[1]) as c:
    c.execute('create table if not exists tasks (id integer primary key, titulo text not null)')
    c.execute('delete from tasks')
    c.executemany('insert into tasks values (?, ?)', ((i, f'Tarefa sintética {i}') for i in range(1,10001)))
PY
xcrun clang -target arm64-apple-macos13.3 -std=c99 -O2 -DSQLITE_TEMP_STORE=3 -c "$SQLITE3MC_DIR/sqlite3.c" -o "$ENSAIO_DIR/sqlite3mc.o"
xcrun swiftc -target arm64-apple-macos13.3 "$fonte/main.swift" "$ENSAIO_DIR/sqlite3mc.o" -o "$base/MacOS/Ensaio"
xcrun swiftc -target arm64-apple-macos13.3 -O "$fonte/medir_chaves.swift" "$ENSAIO_DIR/sqlite3mc.o" -o "$ENSAIO_DIR/medir-chaves"
codesign --force --sign - --options runtime --entitlements "$ENSAIO_DIR/entitlements.plist" "$ENSAIO_DIR/Ensaio.app"
codesign --verify --verbose "$ENSAIO_DIR/Ensaio.app"
