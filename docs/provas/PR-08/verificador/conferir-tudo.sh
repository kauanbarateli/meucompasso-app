#!/bin/sh
# Roda os vetores nas duas implementações e depois exige que ambas REPROVEM
# cópias adulteradas. Um conferidor que nunca reprova não prova nada.
# uso: sh conferir-tudo.sh <pasta do hash-wasm> <python com argon2-cffi e pycryptodome>
set -eu
aqui=$(cd "$(dirname "$0")" && pwd)
hashwasm=$1
python=$2
vetores="$aqui/../vetores/cofre-v1.json"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

node "$aqui/webcrypto/node.mjs" "$hashwasm" "$vetores"
"$python" -I "$aqui/python/conferir.py" "$vetores" "$aqui/primitivas.json"

"$python" -I - "$vetores" "$tmp" <<'P'
import json, sys
origem, pasta = sys.argv[1], sys.argv[2]

def trocar(texto):
    meio = len(texto) // 2
    return texto[:meio] + ("A" if texto[meio] != "A" else "B") + texto[meio + 1:]

def envelope(v):
    v["cofres"]["a"]["senha"]["envelope"] = trocar(v["cofres"]["a"]["senha"]["envelope"])

def item(v):
    v["cofres"]["b"]["itens"][0]["version"] += 1

def chave_aceita(v):
    # Uma recusa que passa a ser um pedido legítimo tem de aparecer como falha.
    r = next(r for r in v["recusas"] if r["nome"] == "chave de outra conta digitada")
    r["cofre"] = "a"

# Um vazamento por vez: juntos, um deles esconderia a falta de detecção do outro.
def vazamento_texto(v):
    v["banco_copiado"]["linhas"]["vaults"][0]["nota"] = "Portal sintético da faculdade"

def vazamento_chave(v):
    v["banco_copiado"]["linhas"]["vaults"][0]["chave"] = v["cofres"]["a"]["vault_key"]

def vazamento_texto_de_outro_dono(v):
    # O título acentuado de B numa linha de A também tem de ser visto.
    v["banco_copiado"]["linhas"]["vaults"][0]["nota"] = "Item sintético de B"

def vazamento_chave_de_outro_dono(v):
    v["banco_copiado"]["linhas"]["vaults"][0]["chave"] = v["cofres"]["b"]["vault_key"]

def prova_dispensada(v):
    # Uma troca sem prova que passa a levá-la tem de aparecer como falha.
    r = next(r for r in v["recusas"] if r["nome"] == "verificador certo sem a prova")
    r["proof"] = v["cofres"]["a"]["key_proof"]

def vazio(v):
    # Amostra sem nada a conferir não pode passar.
    v.update(cofres={}, senhas_equivalentes=[], chaves_equivalentes=[], aceitas=[], recusas=[], sal_preso_ao_dono={"donos": []})
    v["banco_copiado"] = {"linhas": {}, "valores_cifrados": [], "textos_que_nao_podem_aparecer": [], "segredos_que_nao_podem_aparecer": []}

for mudanca in (envelope, item, chave_aceita, vazamento_texto, vazamento_chave, vazamento_texto_de_outro_dono,
                vazamento_chave_de_outro_dono, prova_dispensada, vazio):
    with open(origem, encoding="utf-8") as f:
        v = json.load(f)
    mudanca(v)
    with open("%s/%s.json" % (pasta, mudanca.__name__), "w", encoding="utf-8") as f:
        json.dump(v, f, ensure_ascii=False)
P

erros=0
for adulterado in "$tmp"/*.json; do
  nome=$(basename "$adulterado" .json)
  for lado in webcrypto python; do
    if [ "$lado" = webcrypto ]; then
      saida=$(node "$aqui/webcrypto/node.mjs" "$hashwasm" "$adulterado" 2>/dev/null) && ok=sim || ok=nao
    else
      saida=$("$python" -I "$aqui/python/conferir.py" "$adulterado" "$aqui/primitivas.json" 2>/dev/null) && ok=sim || ok=nao
    fi
    # Reprovar por erro de execução não vale: tem de haver conferência falhando.
    if [ "$ok" = sim ] || ! echo "$saida" | grep -q '^FALHOU'; then
      echo "ERRO: $lado não reprovou a adulteração \"$nome\""
      erros=$((erros + 1))
    else
      echo "reprovou como devia: $lado, adulteração \"$nome\""
    fi
  done
done
test "$erros" = 0
