# PR-08 · Desenho criptográfico do Cofre

**Situação: a prova NÃO está aprovada.** Faltam a revisão escrita por uma pessoa que não desenhou e a medida em um M1. Duas leituras por agentes de inteligência artificial já mudaram o formato; elas não contam como essa revisão.

| Arquivo | Conteúdo |
|---|---|
| [desenho.md](desenho.md) | Ameaças, formato 1, decisões com motivo e limite, parâmetros, exigências para MC27 |
| [perguntas-do-revisor.md](perguntas-do-revisor.md) | Pacote para quem revisar: perguntas, respostas do autor, pontos em aberto, folha de parecer |
| [antes-de-confiar.md](antes-de-confiar.md) | O que a pessoa precisa entender |
| [medidas.md](medidas.md) | Tempo de desbloqueio |
| [vetores/cofre-v1.json](vetores/cofre-v1.json) | Vetores do formato 1, só com dados sintéticos |
| `verificador/` | Duas implementações, respostas oficiais das primitivas, medida e página de prova |

## Como conferir

As bibliotecas ficam **fora do repositório**, em uma pasta temporária sua (`$LIBS`). Nada entra no `package.json`.

```sh
# hash-wasm 4.13.0 (npm). Confira a integridade antes de extrair:
# sha512-GrWl7wsV46fKIXQZB5ebskLZLAmKL6d9RS0fspCxDeQyjoNu1AfTJTMLPOJyfzaQm0ldFiwFN21/w+sE/kgEFQ==
mkdir -p "$LIBS/hash-wasm" && curl -sSL https://registry.npmjs.org/hash-wasm/-/hash-wasm-4.13.0.tgz | tar -xz -C "$LIBS/hash-wasm" --strip-components 1

python3 -m venv "$LIBS/venv"
"$LIBS/venv/bin/python" -m pip install argon2-cffi==25.1.0 argon2-cffi-bindings==25.1.0 pycryptodome==4.8.0 cffi==2.0.0 pycparser==2.23

# Vetores nas duas implementações, e exigência de que cópias adulteradas reprovem
sh verificador/conferir-tudo.sh "$LIBS/hash-wasm" "$LIBS/venv/bin/python"

# Opcional: os mesmos vetores dentro do Chromium e do WebKit (playwright-core 1.63.0)
mkdir -p "$LIBS/playwright-core" && curl -sSL https://registry.npmjs.org/playwright-core/-/playwright-core-1.63.0.tgz | tar -xz -C "$LIBS/playwright-core" --strip-components 1
node verificador/navegador/rodar.mjs "$LIBS/hash-wasm" "$LIBS/playwright-core" webkit conferir
node verificador/navegador/rodar.mjs "$LIBS/hash-wasm" "$LIBS/playwright-core" chromium conferir

# Opcional, só no Mac: dentro do WKWebView, com esquema próprio
swiftc -o "$LIBS/webview" verificador/mac/webview.swift
"$LIBS/webview" "$PWD" "$LIBS/hash-wasm" conferir

# Controles: exigem saída de erro com amostra adulterada, vazia ou sem resultado
sh verificador/controle-de-saida.sh webview "$LIBS/webview" "$LIBS/hash-wasm"
sh verificador/controle-de-saida.sh webkit "$LIBS/playwright-core" "$LIBS/hash-wasm"
sh verificador/controle-de-saida.sh chromium "$LIBS/playwright-core" "$LIBS/hash-wasm"

# Medida do desbloqueio (é esta que falta rodar em um M1)
"$LIBS/webview" "$PWD" "$LIBS/hash-wasm" medir
node verificador/navegador/rodar.mjs "$LIBS/hash-wasm" "$LIBS/playwright-core" webkit medir 131072 3 1
```

Argon2 usa muita memória: rode um comando por vez. Os comandos do Playwright usam os navegadores já instalados na máquina para essa versão.

Para refazer os vetores, `node verificador/webcrypto/gerar.mjs "$LIBS/hash-wasm"`. Todo valor "aleatório" sai de um rótulo, então o arquivo é reproduzível.

## Versões usadas na prova

Node 26.13.0 (WebCrypto) · hash-wasm 4.13.0 · Python 3.9.6 · argon2-cffi 25.1.0 (código de referência em C) · PyCryptodome 4.8.0 · playwright-core 1.63.0 · Swift 6.4.4 · macOS 27.2.1.

## O que os vetores cobrem

182 conferências em cada implementação: primitivas com resposta publicada, derivações (inclusive o sal preso ao dono e a prova da chave), envelopes, itens até o teto, chave escrita, o formato e o custo que a consulta anuncia, o que o servidor compara (verificador, prova, `vault_id` atual e aposentados), o que o banco copiado mostra, 8 operações que têm de dar certo e 74 recusas com código estável. A prova do passe (desenho, D9) **não** está nos vetores. A parte do servidor é **simulada** por comparações dentro do conferidor: ainda não há API.

## O quanto as duas implementações são independentes

WebCrypto com Argon2id em WebAssembly, de um lado. Python com PyCryptodome e o Argon2 de referência em C, do outro. **Código e bibliotecas são diferentes, o autor é o mesmo.** Um erro de entendimento do desenho se repetiria nas duas. No gerador, o sal preso ao dono, a raiz da senha e a prova são calculados pela fórmula escrita por extenso, sem chamar as funções que serão conferidas. Antes de comparar o formato, as duas conferem respostas publicadas: Argon2id do [repositório de referência](https://github.com/P-H-C/phc-winner-argon2/blob/master/src/test.c), HKDF do [RFC 5869](https://www.rfc-editor.org/rfc/rfc5869), AES-256-GCM do caso 16 de McGrew e Viega e PAE dos exemplos do [PASETO](https://github.com/paseto-standard/paseto-spec/blob/master/docs/01-Protocol-Versions/Common.md).

## Fontes

Consultadas em 25/12/2026: RFC 9106 (setembro de 2021), RFC 5869 (maio de 2010), RFC 8265 (outubro de 2017), RFC 9807 (julho de 2025), NIST SP 800-38D (2007), NIST SP 800-63B-4 (julho de 2025), OWASP Password Storage Cheat Sheet, rascunho "Modern Algorithms in the Web Cryptography API" de 21/12/2026 e especificação PASETO.
