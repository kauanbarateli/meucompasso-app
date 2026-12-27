#!/bin/sh
# Prova que os programas que rodam os vetores em um motor de navegador saem com
# erro quando devem. Copia a prova para uma pasta temporária e adultera a cópia.
# uso: sh controle-de-saida.sh webview <executável compilado> <pasta do hash-wasm>
#      sh controle-de-saida.sh <chromium|webkit> <pasta do playwright-core> <pasta do hash-wasm>
set -eu
aqui=$(cd "$(dirname "$0")" && pwd)
prova=$(dirname "$aqui")
motor=$1
programa=$2
hashwasm=$3
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

for amostra in integra adulterada vazia sem_resultado; do
  mkdir "$tmp/$amostra"
  cp -R "$prova/verificador" "$prova/vetores" "$tmp/$amostra/"
done

python3 -I - "$tmp" <<'P'
import json, sys

def mudar(amostra, mudanca):
    caminho = "%s/%s/vetores/cofre-v1.json" % (sys.argv[1], amostra)
    with open(caminho, encoding="utf-8") as f:
        v = json.load(f)
    mudanca(v)
    with open(caminho, "w", encoding="utf-8") as f:
        json.dump(v, f, ensure_ascii=False)

def texto_vazado(v):
    v["banco_copiado"]["linhas"]["vaults"][0]["nota"] = "Portal sintético da faculdade"

def sem_conteudo(v):
    v.update(cofres={}, senhas_equivalentes=[], chaves_equivalentes=[], aceitas=[], recusas=[], sal_preso_ao_dono={"donos": []})
    v["banco_copiado"] = {"linhas": {}, "valores_cifrados": [], "textos_que_nao_podem_aparecer": [], "segredos_que_nao_podem_aparecer": []}

mudar("adulterada", texto_vazado)
mudar("vazia", sem_conteudo)
P

# Um conferidor que volta sem ter conferido nada também não pode passar.
echo 'export async function conferir() { return { passou: 0, falhou: [] }; }' > "$tmp/sem_resultado/verificador/webcrypto/conferir.mjs"

erros=0
for amostra in integra adulterada vazia sem_resultado; do
  if [ "$motor" = webview ]; then
    saida=$("$programa" "$tmp/$amostra" "$hashwasm" conferir 2>&1) && codigo=0 || codigo=$?
  else
    saida=$(node "$tmp/$amostra/verificador/navegador/rodar.mjs" "$hashwasm" "$programa" "$motor" conferir 2>&1) && codigo=0 || codigo=$?
  fi
  if [ "$amostra" = integra ]; then
    [ "$codigo" = 0 ] && certo=sim || certo=nao
  else
    # Sair com erro não basta: tem de ser por conferência reprovada.
    if [ "$codigo" != 0 ] && echo "$saida" | grep -q '^FALHOU'; then certo=sim; else certo=nao; fi
  fi
  if [ "$certo" = sim ]; then
    echo "certo: $motor, amostra $amostra, saída $codigo"
  else
    echo "ERRO: $motor, amostra $amostra, saída $codigo"
    erros=$((erros + 1))
  fi
done
test "$erros" = 0
