# Contrato `atualizacao/v1`

A lista de versões que o app de Mac lê. Quem escreve: [`infra/versoes/publicar.ts`](../../../infra/versoes/publicar.ts). Quem lê: o app, em `apps/mac/Packages/Atualizacao`.

O arquivo publicado é um envelope `{"lista": base64, "assinatura": base64}`. A assinatura é Ed25519 sobre os bytes de `lista`, e nada é lido antes de ela conferir. [`lista.exemplo.json`](lista.exemplo.json) mostra o conteúdo de `lista`.

| Campo | O que é |
|---|---|
| `formato` | `1`. Outro número é lista ilegível |
| `serie` | só cresce: o app recusa série menor que a última aceita |
| `estavel`, `teste` | o pacote de cada canal; `teste` é opcional |
| `versao`, `compilacao` | três números separados por ponto, e um inteiro |
| `url` | HTTPS, no mesmo domínio e porta da lista |
| `tamanho`, `sha256`, `assinatura` | do pacote: bytes, resumo em hexadecimal e Ed25519 em base64 |
| `sistemaMinimo` | o menor macOS que abre a versão |
