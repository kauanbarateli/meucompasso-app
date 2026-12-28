# Reproduzir a prova descartável

A prova cria apenas dados sintéticos e não é código do produto. Rode os comandos a partir da raiz do repositório em um Mac de ensaio. Eles usam `invalid.exemplo.ensaio.pr01` como identificador do contêiner; confira se ele não contém dados que precise preservar. Não altere ou remova outro contêiner nem outros itens do Keychain.

## Preparar e construir

Defina `VEZ` como o caminho do executável da fila local e `DEVELOPER_DIR` como o diretório Developer do Xcode. A primeira etapa baixa do registro npm `better-sqlite3-multiple-ciphers@13.1.1` (pacote de aproximadamente 14,18 MB) e sua dependência declarada; desabilita scripts de instalação, usa armazenamento temporário e não instala nada globalmente nem baixa do GitHub. O pacote contém a amalgamação SQLite3 Multiple Ciphers 2.7.0. O SHA-256 de `deps/sqlite3/sqlite3.c` fixado é `73e7633632a58234aa9d01e88f16306f35ba4ea81b64a16a306b303e04624a49`; `construir.sh` recusa divergências. Para atualizar, revise a origem e licenças, fixe a nova versão e hash, valide compatibilidade e migração de bases existentes e refaça os testes; não altere o hash apenas para fazê-lo passar. Ambos declaram licença MIT; uma distribuição futura também precisa incluir os avisos das bibliotecas de terceiros indicados pelo projeto SQLite3 Multiple Ciphers.

```bash
export ENSAIO_DIR="$(mktemp -d)"
mkdir -p "$ENSAIO_DIR/pacote"
printf '%s\n' '{"name":"ensaio-cifra","private":true,"version":"1.0.0"}' > "$ENSAIO_DIR/pacote/package.json"
"$VEZ" 'PR-01 obter SQLite cifrado' -- pnpm --dir "$ENSAIO_DIR/pacote" add --ignore-scripts --store-dir "$ENSAIO_DIR/store" --registry https://registry.npmjs.org/ better-sqlite3-multiple-ciphers@13.1.1
export SQLITE3MC_DIR="$ENSAIO_DIR/pacote/node_modules/better-sqlite3-multiple-ciphers/deps/sqlite3"
"$VEZ" 'PR-01 construir ensaio' -- bash docs/provas/PR-01/ensaio/construir.sh
export ENSAIO_APP="$ENSAIO_DIR/Ensaio.app/Contents/MacOS/Ensaio"
```

## Executar os scripts

Cada comando usa o app recém-construído. As capturas usam apenas o número da janela do próprio ensaio e exigem autorização do macOS para gravação de tela. Os scripts de comparação criam bancos sintéticos e apagam suas chaves ao encerrar normalmente.

```bash
PROVA=docs/provas/PR-01/ensaio
"$VEZ" --leve 'PR-01 ponte' -- python3 "$PROVA/ponte_app_teste.py"
"$VEZ" --leve 'PR-01 causa de rede' -- python3 "$PROVA/causa_teste.py"
"$VEZ" 'PR-01 comparar formatos de chave' -- python3 "$PROVA/testar_chaves.py"
"$VEZ" --leve 'PR-01 banco cifrado ativo' -- python3 "$PROVA/cifra_viva_teste.py"
"$VEZ" --leve 'PR-01 tela cifrada' -- python3 "$PROVA/tela_banco_teste.py"
"$VEZ" --leve 'PR-01 amostrar rede' -- python3 "$PROVA/rede_teste.py"
"$VEZ" --leve 'PR-01 medir tela' -- python3 "$PROVA/medir_tela.py" 1
"$VEZ" --leve 'PR-01 captura solida' -- python3 "$PROVA/captura_teste.py" solido
"$VEZ" --leve 'PR-01 captura vidro' -- python3 "$PROVA/captura_teste.py" vidro
"$VEZ" 'PR-01 comparar bancos' -- python3 "$PROVA/comparar_banco.py"
"$VEZ" 'PR-01 comparar telas' -- python3 "$PROVA/comparar_telas.py"
```

Para as 100 interrupções, cada lote de dez entra separadamente na fila. O identificador exclusivo associa a chave ao banco desta série; ele não contém a chave. Execute o bloco em Bash para que o `trap` remova essa chave mesmo se um lote falhar. O teste verifica a recusa sem chave, reabre pelo app e confere integridade, confirmações e atomicidade, registrando em cada lote quantas transações seguintes ficaram com zero ou 128 linhas. O primeiro lote inclui controle negativo do verificador.

```bash
(
set -e
export ENSAIO_SERVICO="invalid.exemplo.ensaio.cor2.$(uuidgen)"
"$VEZ" --leve 'PR-01 criar chave de teste' -- "$ENSAIO_APP" --chave-criar "$ENSAIO_SERVICO"
trap '"$VEZ" --leve "PR-01 apagar chave de teste" -- "$ENSAIO_APP" --chave-apagar "$ENSAIO_SERVICO"' EXIT
for inicio in 1 11 21 31 41 51 61 71 81 91; do
  "$VEZ" "PR-01 interrupcoes $inicio" -- python3 "$PROVA/interrupcoes_app.py" "$inicio"
done
)
```

Confira as saídas de cada lote: um erro interrompe a sequência. Ao final, confirme que o app não está em execução e remova apenas dados criados pelo ensaio no contêiner identificado acima; o macOS pode proteger os metadados do contêiner. O diretório temporário contém apenas a biblioteca obtida e os artefatos sintéticos da prova.
