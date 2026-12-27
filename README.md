# Meu Compasso

Organização pessoal em um painel: tarefas, projetos, agenda, estudos e dinheiro. Hoje o repositório tem só a fundação: a estrutura, a verificação automática, a base comum e uma página de exemplo.

## Começar

Precisa do Node 26.13.0 (`.node-version`) e do pnpm, que troca sozinho para a versão de `packageManager`. Em um clone limpo, um comando instala as dependências e confere tudo:

```sh
pnpm verificar
```

Ele roda, nesta ordem, e cada parte também roda sozinha:

| Comando | Confere |
|---|---|
| `pnpm tipos` | TypeScript |
| `pnpm estilo` | formatação e lint com Biome; `pnpm estilo:corrigir` aplica |
| `pnpm fronteiras` | atalhos proibidos pela arquitetura ([regras](config/fronteiras/README.md)) |
| `pnpm testes` | Vitest, com até 4 trabalhadores e sem contêiner |

Ver a página de exemplo: `pnpm --filter @app/web dev`.

## Onde fica

```text
apps/web/        o aplicativo do navegador (Next.js)
packages/base/   tempo, dinheiro, identificadores, erros e o nome do produto
config/          verificação de fronteiras
docs/            decisões (adr), instruções para agentes e registro de origem
produto.json     nome, nome curto, frase e marca
```

`modules/` e os outros pacotes nascem com o primeiro ticket que os usar. Cada um precisa de `package.json`; a checagem de tipos os inclui sozinha.

O nome do produto pode mudar: edite `produto.json`. Escrito em qualquer arquivo de código, ele faz `pnpm fronteiras` falhar.

## Integração contínua

[O fluxo do GitHub Actions](.github/workflows/verificar.yml) roda o mesmo `pnpm verificar` em Linux. **Ele está escrito e ainda não foi executado**: o envio ao repositório remoto não foi autorizado. A duração de cada execução será a medida para notar quando a verificação ficar lenta.

## Versões

Fixadas sem intervalo, no `package.json` de cada pacote e no `pnpm-lock.yaml`. O TypeScript é o 7.1.2, a versão mais nova na consulta de 25/12/2026: o verificador de fronteiras (dependency-cruiser 18.9.1) entende a partir da 7.1, e o Next.js 16.5.3 confere os tipos pela linha de comando do próprio TypeScript.

`neon.ts` guarda a ligação com o banco. Nada neste repositório o executa.

## Para agentes

Comece por [AGENTS.md](AGENTS.md).
