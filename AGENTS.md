# Instruções para quem trabalha neste repositório

Aplicativo de organização pessoal em português do Brasil. Antes de escrever código, leia o ticket, o [glossário](GLOSSARY.md) e os [ADRs](docs/adr/) da área que vai tocar. Onde ficam os tickets e o que significam os estados: [docs/agents](docs/agents/).

## Verificar

`pnpm verificar` roda tipos, estilo, fronteiras e testes. Cada parte roda sozinha: `pnpm tipos`, `pnpm estilo`, `pnpm fronteiras`, `pnpm testes`. Durante o trabalho, rode só o teste que interessa (`pnpm vitest run <pasta>`) e a verificação inteira uma vez no fim.

Os testes com banco (`*.banco.test.ts`) precisam do Docker: a suíte sobe o Postgres desta cópia se ele não estiver no ar e desliga no fim o que ela ligou. Cada andar tem contêiner e porta próprios, sem configurar ([infra/banco](infra/banco/README.md)). Sem banco: `pnpm vitest run --project unidade`.

O roteiro de navegador da vitrine roda à parte: após `pnpm --filter @app/web vitrine:next:build` e `pnpm --filter @app/web vitrine:build`, rode `pnpm --filter @app/web vitrine:testar` com um navegador e um trabalhador. Use a fila da máquina para essas etapas.

**Comando pesado roda um por vez**, depois de conferir que a máquina tem folga: instalar, verificar, suíte de testes, compilar, navegador automatizado, baixar imagem e medir desempenho. Se a máquina tiver uma fila para isso, use a fila. Testes com no máximo 4 trabalhadores. Durante o trabalho, ticket que não usa banco não sobe contêiner; a verificação inteira do fim sobe.

## Git

- Commits em português, objetivos, com o verbo no presente e **sem coautoria nem assinatura de ferramenta**.
- Uma branch por ticket. Não descarte trabalho que você não criou.

## Criar módulo

1. Rode `pnpm novo-modulo` na raiz e informe um identificador minúsculo, sem acentos ou espaços (por exemplo, `notas-pessoais`).
2. Responda se a área precisa funcionar sem internet. A resposta inclui ou omite `local.ts` e define o estado de rede nas duas cascas.
3. Confira a tela vazia, o lugar em Ajustes, o registro do servidor, os manifests das cascas e a linha sem dependências em `config/fronteiras/mapa-de-modulos.json`. O gerador escreve junto das marcas `// novo-modulo:` dos dois registros de telas e da montagem do servidor: não as apague nem as mude de lugar. A tela nova aceita o assistente nas duas cascas; se não puder aceitar, tire `aceitaAssistente` das duas e inclua-a na lista de `paridade-das-cascas.test`.
4. Rode `pnpm install`, `pnpm estilo:corrigir` (ordem dos imports e formato do mapa), o teste gerado e `pnpm verificar`. O comando mostra os módulos tocados; para três ou mais, registre o motivo na revisão.

## Fronteiras

Cada área do produto é um módulo em `modules/`, com poucas portas na raiz da pasta e o interior em `lib/`. `apps/` monta, `modules/` decide, `packages/` não conhece o produto. Regras e motivos: [config/fronteiras](config/fronteiras/README.md).

- Relação nova entre módulos exige ADR e uma linha no mapa.
- Se o ticket pede algo que contraria a organização, pare e pergunte antes.

| Porta | Contém | Pode importar |
|---|---|---|
| `dominio.ts` | tipos e regras puras; tudo entra por parâmetro | `packages/base` e o `dominio` de outro módulo |
| `contrato.ts` | formato validado de comandos, consultas e entidades | `dominio`, `packages/base` |
| `servidor.ts` | casos de uso, leitura no banco, trabalhos | `dominio`, `contrato`, `packages/base`, `packages/servidor`, `packages/conectores`, `servidor` de outro módulo |
| `local.ts` | leitura sem internet; a falta dele declara que o módulo precisa de rede | `dominio`, `contrato`, `packages/base`, `packages/sync`, `local` de outro módulo |
| `interface.tsx` | telas e blocos | `dominio`, `contrato`, `packages/base`, `packages/ui`, `packages/cliente`, `interface` de outro módulo |

O que a tabela não cita não é permitido: `dominio` e `contrato` são os do próprio módulo, salvo `dominio` para `dominio`; de outro módulo, só a mesma porta. Módulos do Node e bibliotecas de banco ou login só em `servidor.ts`. Porta não importa `contracts/` nem `produto.json`: os contratos são lidos por `packages/servidor`, `packages/sync` e testes. Na raiz do módulo há só essas cinco portas; o resto fica em `lib/` ou `tests/`.

Em `dominio.ts` e em `packages/base`, não use `toLocaleString`, `toLocaleDateString` nem `toLocaleTimeString`: número se escreve com `Intl.NumberFormat`, data com `Intl.DateTimeFormat` e `timeZone`.

## Pontos de teste

Os testes entram por quatro pontos, mais os testes puros de regra, sem espiar o interior:

| Ponto | O que exercita | Como |
|---|---|---|
| API | sessão, permissão, regra, banco e recibo | pedido e resposta reais, no processo, contra Postgres em contêiner |
| Motor do cliente | fila, conflito, retomada, troca de conta | dois clientes com armazém em memória e falhas programadas |
| Tela | o que a pessoa vê e faz | navegador automatizado, mesmo roteiro nas duas cascas, com acessibilidade |
| Ponte do Mac | mensagens, limites, SQLite, Keychain | exemplos de `contracts/ponte-mac` lidos em Swift e em TypeScript |

Provedor externo sempre tem simulador. Só dados sintéticos.

## Convenções

- Conceitos em português, iguais ao glossário (`concluirTarefa`). Campos, tabelas e formatos de rede em inglês (`due_on`). Pastas sem acento.
- O nome do produto só existe em `produto.json` e na documentação. Pacotes usam `@app/`.
- Dia civil, instante e fuso são tipos diferentes (`@app/base/tempo`). Nenhuma regra chama o relógio.
- Dinheiro em centavos inteiros. A sobra de uma divisão vai para a primeira parcela.
- Versões exatas no `package.json`.
- Sem arquivo que só reexporta: importe da porta.
- Comentário explica o porquê ou uma armadilha.
- Cada módulo e pacote tem um README curto: o que promete, portas, invariantes e como testar.
- Testes e ferramentas nunca abrem `.env*` nem usam banco que não seja local.

## Definição de pronto

- `pnpm verificar` passa.
- Os testes entram pelos quatro pontos.
- Entidade nova participa da suíte de isolamento entre as contas A e B, e da exportação e exclusão da conta quando existirem.
- Módulo novo se registra no que já existir: menu, Painel, Ajustes, captura, vínculos, avisos, busca e assistente.
- A tela cobre vazio, carregando, erro e sem permissão; no Mac, também sem internet; conflito e valores ocultos quando existirem.
- A mesma tela é conferida no app do Mac, se ele já existir.
- Funciona por teclado, com foco visível, nos temas claro e Grafite e com movimento reduzido. Cor nunca é a única pista.
- Tela sem quadro no Figma só fecha com capturas nos dois temas aprovadas pelo responsável.
- Diagnóstico registra tipo, duração, código e contagem. Nunca título, nome, endereço, valor ou texto.
- README do módulo e glossário atualizados quando a promessa mudar.
