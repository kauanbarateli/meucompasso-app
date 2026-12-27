#!/usr/bin/env bash
# Monta o app: pacote, binário e assinatura local, sem conta da Apple. É trabalho pesado.
#
#   construir.sh [--ensaio] [--conta arquivo.json] [--recibo valor] [--identificador id]
#                [--produto produto.json] [--destino pasta] [--versao 0.0.0] [--compilacao N]
#
#   --ensaio   identificador próprio, terminado em .ensaio, e ordens pela entrada padrão
#   --conta    compilação de teste: leva o endereço do serviço local e a conta sintética. Sem
#              --ensaio, sai o app de teste: identificador em .teste, "(teste)" no nome
#   --recibo   valor do recibo de instalação, guardado dentro do app
#   --identificador  o do app de teste daquela instalação, terminado em .teste
#   --versao, --compilacao  no lugar dos de identidade.json: é como o ensaio faz duas versões
#
#   LISTA_DE_VERSOES          endereço HTTPS da lista assinada de versões
#   CHAVE_DAS_VERSOES         chave pública Ed25519, em base64; sem a variável, a de identidade.json.
#                             Sem endereço ou sem chave, o app não procura atualização
#   IDENTIDADE_DE_ASSINATURA  ver assinar.sh
set -euo pipefail

raiz="$(cd "$(dirname "$0")/../../.." && pwd)"
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"

ensaio="" conta="" recibo="" proprio="" produto="$raiz/produto.json" destino="$raiz/dist/mac"
versao="" compilacao=""
while [ $# -gt 0 ]; do
  case "$1" in
    --ensaio) ensaio=1; shift ;;
    --conta) conta="$2"; shift 2 ;;
    --recibo) recibo="$2"; shift 2 ;;
    --identificador) proprio="$2"; shift 2 ;;
    --produto) produto="$2"; shift 2 ;;
    --destino) destino="$2"; shift 2 ;;
    --versao) versao="$2"; shift 2 ;;
    --compilacao) compilacao="$2"; shift 2 ;;
    *) echo "Opção desconhecida: $1" >&2; exit 64 ;;
  esac
done

ler() { plutil -extract "$2" raw -o - "$1"; }
identidade="$raiz/apps/mac/identidade.json"
identificador="$(ler "$identidade" identificador)${ensaio:+.ensaio}"
arquivo="$(ler "$identidade" arquivo)"
# O nome que a pessoa vê só existe no produto.json.
nome="$(ler "$produto" name)"
# Nada que leve conta sintética sai com a identidade do app de verdade.
teste=""
if [ -n "$conta" ] && [ -z "$ensaio" ]; then
  teste=1
  identificador="$identificador.teste"
  arquivo="$arquivo-teste"
  nome="$nome (teste)"
fi
if [ -n "$proprio" ]; then
  [ -n "$teste" ] && [[ "$proprio" == "$(ler "$identidade" identificador)".*.teste ||
    "$proprio" == "$(ler "$identidade" identificador)".teste ]] ||
    { echo "--identificador só vale para o app de teste e termina em .teste." >&2; exit 64; }
  identificador="$proprio"
fi
contrato="$(ler "$raiz/contracts/sync/v1/comando.schema.json" properties.contract.const)"
contrato="${contrato##*/v}"

(cd "$raiz/apps/mac" && pnpm -s pacote)

opcoes=(-c release --arch arm64 --package-path "$raiz/apps/mac"
  --scratch-path "$raiz/dist/mac/swift${ensaio:+-ensaio}")
[ -n "$ensaio" ] && opcoes+=(-Xswiftc -DENSAIO)
swift build "${opcoes[@]}"
binario="$(swift build "${opcoes[@]}" --show-bin-path)/Principal"

app="$destino/$arquivo.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/pt-BR.lproj"
cp "$binario" "$app/Contents/MacOS/$arquivo"
cp -R "$raiz/dist/mac/pacote" "$app/Contents/Resources/pacote"

info="$app/Contents/Info.plist"
plutil -create xml1 "$info"
texto() { plutil -insert "$1" -string "$2" "$info"; }
texto CFBundleIdentifier "$identificador"
texto CFBundleExecutable "$arquivo"
texto CFBundleName "$nome"
# O Finder só mostra o nome traduzido quando este é o nome do arquivo.
texto CFBundleDisplayName "$arquivo"
texto CFBundlePackageType APPL
texto CFBundleInfoDictionaryVersion 6.0
texto CFBundleDevelopmentRegion pt-BR
texto CFBundleShortVersionString "${versao:-$(ler "$identidade" versao)}"
texto CFBundleVersion "${compilacao:-$(ler "$identidade" compilacao)}"
texto LSMinimumSystemVersion "$(ler "$identidade" sistemaMinimo)"
texto NSPrincipalClass NSApplication
# A assinatura do pacote fixa o destino. O serviço nunca escolhe outra origem ou bucket.
if [ -n "${ARMAZENAMENTO_ORIGEM:-}" ] && [ -n "${ARMAZENAMENTO_BUCKET:-}" ]; then
  texto OrigemDoArmazenamento "$ARMAZENAMENTO_ORIGEM"
  texto BucketDoArmazenamento "$ARMAZENAMENTO_BUCKET"
fi
# Sem os dois, o app não procura atualização.
chave="${CHAVE_DAS_VERSOES:-$(ler "$identidade" chaveDasVersoes)}"
if [ -n "${LISTA_DE_VERSOES:-}" ] && [ -n "$chave" ]; then
  texto ListaDeVersoes "$LISTA_DE_VERSOES"
  texto ChaveDasVersoes "$chave"
fi
plutil -insert NSHighResolutionCapable -bool true "$info"
plutil -insert LSHasLocalizedDisplayName -bool true "$info"
plutil -insert VersaoDoContrato -integer "$contrato" "$info"
# Só o app de verdade atende o esquema de links: o de ensaio e o de teste não o disputam.
if [ -z "$ensaio$teste" ]; then
  plutil -insert CFBundleURLTypes -json \
    "[{\"CFBundleURLName\":\"$identificador\",\"CFBundleURLSchemes\":[\"$(ler "$identidade" esquemaDeLinks)\"]}]" \
    "$info"
fi

nomes="$app/Contents/Resources/pt-BR.lproj/InfoPlist.strings"
plutil -create xml1 "$nomes"
plutil -insert CFBundleName -string "$nome" "$nomes"
plutil -insert CFBundleDisplayName -string "$nome" "$nomes"

if [ -n "$conta" ]; then
  cp "$conta" "$app/Contents/Resources/ensaio.json"
  # O serviço de teste atende em http, nesta máquina.
  plutil -insert NSAppTransportSecurity -json '{"NSAllowsLocalNetworking":true}' "$info"
fi

if [ -n "$recibo" ]; then printf '%s' "$recibo" >"$app/Contents/Resources/recibo"; fi

bash "$raiz/apps/mac/scripts/assinar.sh" "$app" "$identificador"
echo "$app"
