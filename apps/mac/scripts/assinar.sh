#!/usr/bin/env bash
# Assina o app e confere a assinatura.
#
#   assinar.sh <app> <identificador>
#
#   IDENTIDADE_DE_ASSINATURA  o certificado "Developer ID Application" de quem publica. Sem a
#                             variável a assinatura é local: serve só neste Mac.
set -euo pipefail

raiz="$(cd "$(dirname "$0")/../../.." && pwd)"
app="$1" identificador="$2"
entitlements="${3:-$raiz/apps/mac/App/entitlements.plist}"
quem="${IDENTIDADE_DE_ASSINATURA:--}"
# Com o ambiente endurecido, que a notarização exige.
opcoes=(--force --sign "$quem" --options runtime --identifier "$identificador"
  --entitlements "$entitlements")
if [ "$quem" = "-" ]; then
  # O requisito pelo identificador faz o macOS reconhecer a versão nova como o mesmo app.
  opcoes+=("-r=designated => identifier \"$identificador\"")
else
  # Com certificado, o requisito passa a citar a equipe, e a data vem do servidor da Apple.
  opcoes+=(--timestamp)
fi
codesign "${opcoes[@]}" "$app"
codesign --verify --strict "$app"
