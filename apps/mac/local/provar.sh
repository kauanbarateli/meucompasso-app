#!/bin/bash
set -euo pipefail
[[ "$GITHUB_ACTIONS" == true && "$RUNNER_OS" == macOS && "$1" == "$RUNNER_TEMP/entrega" ]] || exit 64
cd "$(dirname "$0")/../../.."
out="$1"
name=$(plutil -extract name raw produto.json)
# O Vitest já montou a prova. O passo de entrega só aceita o ZIP conferido.
if [[ -e "$RUNNER_TEMP/local-ok" ]]; then
  cd "$out"
  shasum -a 256 -c SHA256.txt
  cmp provas.txt "$RUNNER_TEMP/local-ok"
  if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms95c-* ]]; then
    for step in Create Read Copy Purge Restore Reopen; do
      grep -Fx "OK backupUILibrary$step" provas.txt
    done
    printf '::notice title=MS-95 C::Leitura com pausa, busca sem rede e com resposta, foto, copia e restauracao\n'
  fi
  if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms115* ]]; then
    # As anotações públicas levam apenas os números da imagem sintética.
    grep -E '^MS115 [0-9 ]+$' provas.txt | while IFS= read -r sample; do
      printf '::notice title=MS-115::%s\n' "$sample"
    done
  fi
  if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms93-* ]]; then
    grep -E '^MS93 10000 1000 [0-9]+ [0-9]+$' provas.txt | while IFS= read -r sample; do
      printf '::notice title=MS-93::%s\n' "$sample"
    done
  fi
  if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms94-* ]]; then
    grep -Fx 'MS94 10000 1000 arquivos-iguais diaria' provas.txt
    grep -Fx 'MS94 4 interrupcoes 3 antigas 1 nova' provas.txt
    printf '::notice title=MS-94::MS94 10000 tarefas, 1000 arquivos iguais, diaria e 4 interrupcoes\n'
  fi
  if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms94-c-* ]]; then
    for mark in 'OK backupUI' 'OK backupUIRestore' 'OK backupUIReopen' 'OK cópia após interrupção' 'MS94 fotos conferidas antes e depois da troca'; do
      grep -Fx "$mark" provas.txt
    done
    printf '::notice title=MS-93/94 C::Ajustes, copia danificada, bloqueio do atalho na troca, fotos, notas, reabertura e limpeza
'
  fi
  exit
fi
work=$(mktemp -d "$RUNNER_TEMP/local.XXXXXX")
log="$work/build.log"
cp apps/mac/identidade.json "$work/before.json"
diagnose() {
  echo "Falhou na linha $1."
  grep -Em2 'error:|Error:|fatal:|failed|error during' "$log" || tail -4 "$log"
}
trap 'diagnose $LINENO' ERR
pnpm --filter @app/mac exec vite build --config vite.local.ts > "$log" 2>&1
test -s dist/mac/local/licencas.txt
if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms114b* ]]; then
  pnpm --filter @app/mac exec vite build --config vite.prova-notas.ts --outDir "$work/roteiro" > "$log" 2>&1
  test -s "$work/roteiro/note-area.js"
fi
if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms115* || $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms94-c-* || $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms95c-* ]]; then
  pnpm --filter @app/mac exec vite build --config vite.prova-fotos.ts --outDir "$work/roteiro" > "$log" 2>&1
  test -s "$work/roteiro/photos.js"
  swiftc -O apps/mac/local/Provas/SyntheticPhoto.swift -o "$work/sample" > "$log" 2>&1
  "$work/sample" "$work/sintetica.jpg"
  if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms95c-* ]]; then
    sips -z 480 320 "$work/sintetica.jpg" --out "$work/catalogo.jpg" >>"$log"
  fi
  printf 'MS115 6000 4000 %s\n' "$(stat -f%z "$work/sintetica.jpg")" >> "$work/steps"
fi
app="$work/prova/$name.app"
binary="$app/Contents/MacOS/AppLocal"
run() { python3 apps/mac/local/Provas/window.py "$binary" "$1" >> "$work/steps"; }
verify() {
  codesign --verify --deep --strict "$1"
  [[ $(lipo -archs "$1/Contents/MacOS/AppLocal") = arm64 ]]
  codesign -d --entitlements - --xml "$1" >"$work/rights" 2>"$work/verify.log"
  python3 - "$work/rights" <<'PY'
import plistlib, sys
with open(sys.argv[1], "rb") as f:
    if plistlib.load(f) != {
        "com.apple.security.app-sandbox": True,
        "com.apple.security.network.client": True,
        "com.apple.security.files.user-selected.read-write": True,
        "com.apple.security.files.bookmarks.app-scope": True,
    }:
        raise SystemExit("permissões inesperadas")
PY
}
for v in 1 2; do
  bash apps/mac/local/montar.sh "$work" "$v" prova >"$log" 2>&1
  verify "$app"
  codesign --display --verbose=4 "$app" 2>"$work/sig"
  grep '^CDHash=' "$work/sig" >> "$work/hashes"
  if [[ $v = 1 ]]; then
    run first
    if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms115* ]]; then
      run photoFirst
      cmp "$work/sintetica.jpg" "$app/Contents/Resources/sintetica.jpg"
    fi
    if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms114* ]]; then
      mkdir "$work/Notas"
      # O macOS concede a pasta à versão 1. A versão 2 só recebe o marcador salvo.
      python3 - "$app" "$work/Notas" "$log" <<'PYOPEN'
import pathlib, subprocess, sys
app, folder, log = sys.argv[1:]
subprocess.run(["open", "-W", "-n", "-a", app, folder, "--stdout", log,
                "--args", "notes1", "0"], check=True, timeout=55)
if "OK notes1" not in pathlib.Path(log).read_text() or (pathlib.Path(folder) / "Oficina/Janela.md").read_bytes() != b"# Janela":
    raise SystemExit("Falha na primeira abertura. " + pathlib.Path(log).read_text()[-120:])
PYOPEN
      echo 'OK notes1' >> "$work/steps"
    fi
    mv "$app" "$work/Anterior.app"
  else
    [[ $(sort -u "$work/hashes" | wc -l) -eq 2 ]]
    run update
    if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms115* ]]; then
      run photoCrash
      run photoRecover
      cmp "$work/sintetica.jpg" "$app/Contents/Resources/sintetica.jpg"
      echo 'OK original intacto' >> "$work/steps"
    fi
    if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms94-* ]]; then
      python3 - "$binary" >> "$work/steps" <<'PYRESTORE'
import signal, subprocess, sys
def run(mode, expected=0):
    actual = subprocess.run([sys.argv[1], mode], timeout=150).returncode
    if actual != expected:
        raise SystemExit(f"MS94 {mode} devolveu {actual}")
for mode in ["restoreSeed", "restoreClean", "restoreCheck", "restoreOld"]:
    run(mode)
for step in ["extracting", "notesReady", "beforeSwap", "afterSwap"]:
    run("restore-" + step, -signal.SIGKILL)
    run("restoreNewCheck" if step == "afterSwap" else "restoreOldCheck")
PYRESTORE
    fi
    if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms93-* ]]; then
      "$binary" backupSeed >> "$work/steps"
      python3 - "$binary" <<'PYKILL'
import signal, subprocess, sys
result = subprocess.run([sys.argv[1], "backupStop"], timeout=60)
if result.returncode != -signal.SIGKILL:
    raise SystemExit("Não chegou à metade da cópia")
PYKILL
      "$binary" backupCheck >> "$work/steps"
    fi
    if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms114* ]]; then
      run notes2
      if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms114b* ]]; then
        printf 'anexo' > "$work/Notas/Oficina/Foto.txt"
        printf 'ignorar' > "$work/Notas/A:B.md"
        run areaFlow
        [[ $(cat "$work/Notas/Materiais/Foto.txt") == anexo && ! -e "$work/Notas/Vazia" ]]
        [[ $(cat "$work/Notas/A:B.md") == ignorar ]]
        [[ ! -e "$work/Notas/Recorte.md" && ! -e "$work/Notas/.excluidas/Recorte.md" ]]
        grep -q '^Externo$' "$work/Notas/Carta.md"
        grep -q '^Local$' "$work/Notas/Carta (cópia de conflito).md"
        run areaCrash
        grep -q '^Antes da queda$' "$work/Notas/Retomar.md"
        run areaRecover
        grep -q '^Depois da queda$' "$work/Notas/Retomar.md"
        printf 'Caderno recuperado\n' > "$work/Notas/Materiais/Projeto.md"
        (cd "$work/Notas" && shasum -a 256 ./*.md Materiais/* > "$work/inventario")
        run areaRebuild
        (cd "$work/Notas" && shasum -a 256 -c "$work/inventario" > "$work/conferencia")
      fi
      mv "$work/Notas" "$work/Movida"
      run notesMissing
      [[ ! -e "$work/Notas" ]]
    fi
    if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms85b* ]]; then
      run saveButton
      run saveQuit
      run saveAbsent
    fi
    run network
    run interrupt
    run recover
    if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms95c-* ]]; then
      for step in Create Read Copy Purge Restore Reopen; do
        run "backupUILibrary$step"
      done
      cmp "$work/sintetica.jpg" "$app/Contents/Resources/sintetica.jpg"
    fi
    if [[ $GITHUB_REF_NAME == provas/so-mac-testes-app-local-ms94-c-* ]]; then
      run backupUI
      run backupUIRestore
      run backupUIReopen
      cmp "$work/sintetica.jpg" "$app/Contents/Resources/sintetica.jpg"
      python3 - "$binary" >> "$work/steps" <<'PYCLEAN'
import signal, subprocess, sys
if subprocess.run([sys.argv[1], "backupStop"], timeout=90).returncode != -signal.SIGKILL:
    raise SystemExit("A cópia deveria parar na linha 5000")
subprocess.run([sys.argv[1], "backupCheck"], timeout=120, check=True)
PYCLEAN
    fi
  fi
done
bash apps/mac/local/montar.sh "$work" 2 release >"$log" 2>&1
release="$work/release/$name.app"
verify "$release"
[[ ! -e "$release/Contents/Resources/sintetica.jpg" && ! -e "$release/Contents/Resources/photos.js" ]]
[[ ! -e "$release/Contents/Resources/check.js" && ! -e "$release/Contents/Resources/note-area.js" ]]
cmp apps/mac/identidade.json "$work/before.json"
diff -qr "$app/Contents/Resources/pagina" "$release/Contents/Resources/pagina"
ditto -c -k --keepParent "$release" "$work/$name.zip"
ditto -x -k "$work/$name.zip" "$work/reopened"
verify "$work/reopened/$name.app"
diff -qr "$release" "$work/reopened/$name.app"
echo "OK sandbox arm64 zip, cliente WebKit, sem servidor" >> "$work/steps"
mkdir "$out"
cp "$work/$name.zip" "$out/"
cp "$work/steps" "$out/provas.txt"
cd "$out"
shasum -a 256 "$name.zip" provas.txt > SHA256.txt
cp provas.txt "$RUNNER_TEMP/local-ok"
cat provas.txt SHA256.txt
