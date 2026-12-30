#!/usr/bin/env bash
# Ensaio do empacotamento, com assinatura local e chave descartável: duas versões do app de
# ensaio, o pacote da nova, a lista assinada e a conferência pelo volume montado. É trabalho
# pesado. Não envia nada à Apple nem publica.
#
#   ensaiar-atualizacao.sh
set -euo pipefail
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
unset IDENTIDADE_DE_ASSINATURA

raiz="$(cd "$(dirname "$0")/../../.." && pwd -P)"
scripts="$raiz/apps/mac/scripts"
publicar="$raiz/infra/versoes/publicar.ts"
# Fora do repositório: é onde a chave privada descartável pode existir.
pasta="$(cd "$(mktemp -d)" && pwd -P)"
volume="$pasta/volume"
limpar() {
  [ ! -d "$volume/Applications" ] || hdiutil detach -quiet "$volume" || true
  rm -rf "$pasta"
}
trap limpar EXIT
arquivo="$(plutil -extract arquivo raw -o - "$raiz/apps/mac/identidade.json")"

bash "$scripts/construir.sh" --ensaio --versao 0.1.0 --compilacao 1 --destino "$pasta/v1"
chave="$(node "$publicar" chave "$pasta/chave.pem")"
LISTA_DE_VERSOES="https://versoes.invalid/lista.json" CHAVE_DAS_VERSOES="$chave" \
  bash "$scripts/construir.sh" --ensaio --versao 0.2.0 --compilacao 2 --destino "$pasta/v2"
bash "$scripts/empacotar.sh" "$pasta/v2/$arquivo.app" "$pasta/novo.dmg"

printf '{"estavel":{"pacote":"%s","versao":"0.2.0","compilacao":2,"url":"%s","sistemaMinimo":"13.3"}}\n' \
  "$pasta/novo.dmg" "https://versoes.invalid/novo.dmg" >"$pasta/pedido.json"
CHAVE_PRIVADA_DAS_VERSOES="$pasta/chave.pem" \
  node "$publicar" lista "$pasta/pedido.json" "$pasta/lista.json"

mkdir -p "$volume"
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$volume" "$pasta/novo.dmg"
novo="$volume/$arquivo.app"
codesign --verify --strict "$novo"
[ "$(plutil -extract CFBundleShortVersionString raw -o - "$novo/Contents/Info.plist")" = 0.2.0 ]
[ "$(plutil -extract ChaveDasVersoes raw -o - "$novo/Contents/Info.plist")" = "$chave" ]
# Sem endereço na compilação, o app não procura atualização.
if plutil -extract ListaDeVersoes raw -o - "$pasta/v1/$arquivo.app/Contents/Info.plist" >/dev/null 2>&1; then
  echo "A compilação sem endereço levou um." >&2
  exit 1
fi
echo "Ensaio do pacote passou."
