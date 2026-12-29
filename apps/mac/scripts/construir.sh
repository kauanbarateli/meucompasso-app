#!/usr/bin/env bash
# Monta o app: pacote, binário e assinatura local, sem conta da Apple. É trabalho pesado.
#
#   construir.sh [--ensaio] [--conta arquivo.json | --servico endereço] [--recibo valor] [--identificador id]
#                [--produto produto.json] [--destino pasta] [--versao 0.0.0] [--compilacao N]
#
#   --ensaio   identificador próprio, terminado em .ensaio, e ordens pela entrada padrão
#   --conta    compilação de teste: leva o endereço do serviço local e a conta sintética. Sem
#              --ensaio, sai o app de teste: identificador em .teste, "(teste)" no nome
#   --servico  o app de verdade, sem "(teste)", ligado a um serviço: leva só o endereço, e a
#              entrada é pelo navegador. Sem --conta e sem --ensaio
#   --recibo   valor do recibo de instalação, guardado dentro do app
#   --identificador  o do app de teste daquela instalação, terminado em .teste; com --servico, o
#                    do app de verdade instalado fora do destino de sempre, em .x<resumo>
#   --versao, --compilacao  no lugar dos de identidade.json: é como o ensaio faz duas versões
#
#   LISTA_DE_VERSOES          endereço HTTPS da lista assinada de versões
#   CHAVE_DAS_VERSOES         chave pública Ed25519, em base64; sem a variável, a de identidade.json.
#                             Sem endereço ou sem chave, o app não procura atualização
#   IDENTIDADE_DE_ASSINATURA  ver assinar.sh
#   GRUPO_DO_WIDGET          grupo habilitado pela equipe Apple; vazio não inclui o widget
set -euo pipefail

raiz="$(cd "$(dirname "$0")/../../.." && pwd)"
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"

ensaio="" conta="" recibo="" proprio="" produto="$raiz/produto.json" destino="$raiz/dist/mac"
versao="" compilacao="" servico=""
while [ $# -gt 0 ]; do
  case "$1" in
    --ensaio) ensaio=1; shift ;;
    --conta) conta="$2"; shift 2 ;;
    --servico) servico="$2"; shift 2 ;;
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
if [ -n "$servico" ]; then
  [ -z "$conta$ensaio" ] || { echo "--servico não vai com --conta nem com --ensaio." >&2; exit 64; }
  [[ "$servico" =~ ^(http://(localhost|127\.0\.0\.1)(:[0-9]+)?|https://[A-Za-z0-9.-]+(:[0-9]+)?)$ ]] ||
    { echo "--servico pede uma origem https, ou http nesta máquina." >&2; exit 64; }
fi
base="$(ler "$identidade" identificador)"
if [ -n "$proprio" ]; then
  if [ -n "$teste" ]; then
    [[ "$proprio" == "$base".*.teste || "$proprio" == "$base".teste ]] ||
      { echo "--identificador do app de teste termina em .teste." >&2; exit 64; }
  elif [ -z "$servico" ] || ! [[ "$proprio" == "$base" || "$proprio" =~ ^"$base"\.x[0-9a-f]+$ ]]; then
    echo "--identificador só vale para o app de teste ou com --servico." >&2
    exit 64
  fi
  identificador="$proprio"
fi
if [ -n "${GRUPO_DO_WIDGET:-}" ]; then
  [[ "$GRUPO_DO_WIDGET" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "Grupo do widget inválido." >&2; exit 64; }
  [ -z "$ensaio$teste" ] || { echo "O app de ensaio ou teste não usa o grupo do app real." >&2; exit 64; }
  [ -n "${IDENTIDADE_DE_ASSINATURA:-}" ] && [ "$IDENTIDADE_DE_ASSINATURA" != "-" ] ||
    { echo "O widget precisa da identidade de assinatura da equipe." >&2; exit 64; }
fi

contrato="$(ler "$raiz/contracts/sync/v1/comando.schema.json" properties.contract.const)"
contrato="${contrato##*/v}"

(cd "$raiz/apps/mac" && pnpm -s pacote)

opcoes=(-c release --arch arm64 --package-path "$raiz/apps/mac"
  --scratch-path "$raiz/dist/mac/swift${ensaio:+-ensaio}")
[ -n "$ensaio" ] && opcoes+=(-Xswiftc -DENSAIO)
swift build "${opcoes[@]}" --product Principal
binario="$(swift build "${opcoes[@]}" --show-bin-path)/Principal"

app="$destino/$arquivo.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/pt-BR.lproj"
cp "$binario" "$app/Contents/MacOS/$arquivo"
cp -R "$raiz/dist/mac/pacote" "$app/Contents/Resources/pacote"

# O ícone sai do PNG gerado do desenho que o produto.json aponta. O app de ensaio e o de teste
# levam o mesmo símbolo em placa clara, para ninguém os confundir com o de verdade.
desenho="$(ler "$produto" brand.icon 2>/dev/null || ler "$raiz/produto.json" brand.icon)"
imagem="$raiz/apps/web/public/${desenho#./}"
imagem="${imagem%.svg}.png"
[ -z "$ensaio$teste" ] || imagem="$raiz/apps/mac/icone-de-teste.png"
tamanhos="$(mktemp -d)"
mkdir "$tamanhos/icone.iconset"
for lado in 16 32 128 256 512; do
  sips -z "$lado" "$lado" "$imagem" --out "$tamanhos/icone.iconset/icon_${lado}x$lado.png" >/dev/null
  sips -z $((lado * 2)) $((lado * 2)) "$imagem" \
    --out "$tamanhos/icone.iconset/icon_${lado}x$lado@2x.png" >/dev/null
done
iconutil -c icns -o "$app/Contents/Resources/icone.icns" "$tamanhos/icone.iconset"
rm -rf "$tamanhos"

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
texto CFBundleIconFile icone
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
# Só o app de verdade atende o esquema de links: o de ensaio, o de teste e a cópia instalada à
# parte não o disputam.
if [ -z "$ensaio$teste" ] && [ "$identificador" = "$base" ]; then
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

if [ -n "$servico" ]; then
  printf '{"api":"%s"}\n' "$servico" >"$app/Contents/Resources/servico.json"
  [[ "$servico" != http://* ]] ||
    plutil -insert NSAppTransportSecurity -json '{"NSAllowsLocalNetworking":true}' "$info"
fi

if [ -n "$recibo" ]; then printf '%s' "$recibo" >"$app/Contents/Resources/recibo"; fi

entitlements="$raiz/apps/mac/App/entitlements.plist"
if [ -n "${GRUPO_DO_WIDGET:-}" ]; then
  swift build "${opcoes[@]}" --product ExtensaoWidget
  widget="$app/Contents/PlugIns/ResumoWidget.appex"
  mkdir -p "$widget/Contents/MacOS"
  cp "$(swift build "${opcoes[@]}" --show-bin-path)/ExtensaoWidget" "$widget/Contents/MacOS/ExtensaoWidget"
  wi="$widget/Contents/Info.plist"
  plutil -create xml1 "$wi"
  plutil -insert CFBundleIdentifier -string "$identificador.widget" "$wi"
  plutil -insert CFBundleExecutable -string ExtensaoWidget "$wi"
  plutil -insert CFBundleName -string "Seu dia" "$wi"
  plutil -insert CFBundlePackageType -string 'XPC!' "$wi"
  plutil -insert CFBundleInfoDictionaryVersion -string 6.0 "$wi"
  plutil -insert CFBundleShortVersionString -string "${versao:-$(ler "$identidade" versao)}" "$wi"
  plutil -insert CFBundleVersion -string "${compilacao:-$(ler "$identidade" compilacao)}" "$wi"
  plutil -insert LSMinimumSystemVersion -string "$(ler "$identidade" sistemaMinimo)" "$wi"
  plutil -insert GrupoDoWidget -string "$GRUPO_DO_WIDGET" "$wi"
  plutil -insert NSExtension -json '{"NSExtensionPointIdentifier":"com.apple.widgetkit-extension"}' "$wi"
  texto GrupoDoWidget "$GRUPO_DO_WIDGET"
  entitlements="$(mktemp -t widget-entitlements)"
  widget_entitlements="$(mktemp -t widget-extensao)"
  trap 'rm -f "$entitlements" "$widget_entitlements"' EXIT
  cp "$raiz/apps/mac/App/entitlements.plist" "$entitlements"
  plutil -insert com.apple.security.application-groups -json "[\"$GRUPO_DO_WIDGET\"]" "$entitlements"
  plutil -create xml1 "$widget_entitlements"
  plutil -insert com.apple.security.app-sandbox -bool true "$widget_entitlements"
  plutil -insert com.apple.security.application-groups -json "[\"$GRUPO_DO_WIDGET\"]" "$widget_entitlements"
  codesign --force --sign "$IDENTIDADE_DE_ASSINATURA" --options runtime --timestamp \
    --identifier "$identificador.widget" --entitlements "$widget_entitlements" "$widget"
  codesign --verify --strict "$widget"
fi

bash "$raiz/apps/mac/scripts/assinar.sh" "$app" "$identificador" "$entitlements"
echo "$app"
