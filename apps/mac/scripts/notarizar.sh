#!/usr/bin/env bash
# Envia o pacote à Apple, grampeia o resultado e confere. Precisa da conta de desenvolvedor.
#
#   notarizar.sh <pacote.dmg>
#
#   PERFIL_DE_NOTARIZACAO     nome do perfil guardado no Chaveiro de quem publica, criado por
#                             `xcrun notarytool store-credentials`. Nenhuma senha passa por aqui.
#   IDENTIDADE_DE_ASSINATURA  o certificado com que o app e o pacote foram assinados
set -euo pipefail
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"

pacote="$1"
if [ -z "${PERFIL_DE_NOTARIZACAO:-}" ] || [ "${IDENTIDADE_DE_ASSINATURA:--}" = "-" ]; then
  echo "Faltam PERFIL_DE_NOTARIZACAO e IDENTIDADE_DE_ASSINATURA. Nada foi enviado." >&2
  exit 64
fi
xcrun notarytool submit "$pacote" --keychain-profile "$PERFIL_DE_NOTARIZACAO" --wait
# Só grampeia o que a Apple aceitou.
xcrun stapler staple "$pacote"
xcrun stapler validate "$pacote"
spctl --assess --type open --context context:primary-signature --verbose "$pacote"
