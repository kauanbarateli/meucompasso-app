# Verificação de fronteiras

Recusa o atalho que a arquitetura proíbe e diz qual regra foi quebrada. Porta única: `verificar.ts`, que também é o comando `pnpm fronteiras`. As regras e seus motivos estão em `lib/regras.ts`.

- A leitura de relógio, fuso, rede e ambiente é feita na árvore de sintaxe (`lib/sintaxe.ts`), com o TypeScript. Contorno de propósito, como `eval` ou um apelido para `Date`, fica por conta da revisão.
- `process` e `node:process` só aparecem em `apps/web`, `packages/servidor`, `config/`, `infra/`, testes e arquivos da raiz.
- `infra/` entra na checagem de tipos e não é importada por `apps/`, `modules/` nem `packages/`. Fora dali qualquer uso é recusado, sem tentar adivinhar se é leitura de ambiente.
- `Intl.DateTimeFormat` só é recusado quando dá para ver que falta o fuso; opções em variável ou com `...` ficam para a revisão. `toLocale*String` é recusado em domínio e base, com qualquer argumento, porque sem tipos não dá para separar número de data.
- `packages/base` inteiro é puro, e `dominio.ts` é puro junto com tudo o que ele alcança.
- A tabela de portas do AGENTS.md está em `lib/portas.ts`: o que ela não cita não é permitido. `lib/` do módulo carrega a permissão da porta que o alcança.
- `paths` e `baseUrl` de `tsconfig` são proibidos; importe pelo nome do pacote ou por caminho relativo.
- Contrato publicado está em `contracts/publicado.json`, com o resumo de cada exemplo. Exemplo novo entra no registro (a falha mostra o resumo); linha que já está em `main` ou `construcao` não se reescreve.
- Pasta nova em `apps/`, `modules/` ou `packages/` entra sozinha na checagem de tipos (`tsconfig.areas.json`) e precisa de `package.json`.
- A regra de tokens visuais cobre telas em `apps/`, `modules/` e `packages/ui/`: CSS usa tokens semânticos para valores fora da lista de layout, e `style` em JSX declara somente propriedades personalizadas. Apenas `packages/ui/tokens.css` define `--mc-*`; referências inexistentes são recusadas. A regra não cobre `createElement`, conteúdo em `<style>`, arquivos `.scss` nem atributos encaminhados por componentes JSX personalizados. Em cálculos, uma variável própria é tratada como valor sem unidade; seu valor em tempo de execução não é inspecionado.
- Cada regra tem um repositório mínimo que a viola em `exemplos/<regra>/` e uma linha em `tests/verificar.test.ts`. Regra nova entra com os dois.
- `exemplos/limpo/` guarda o uso legítimo. Regra que o reprovar está rígida demais.
- Relação nova entre módulos é uma linha em `mapa-de-modulos.json` e um ADR.
- A porta `servidor.ts` pode declarar operações privadas de leitura por POST e os nomes e limites do controle de acesso; só o servidor comum grava os contadores e passes técnicos (ADR 0057).
- Exceção só entra com comentário que explica e cita o ticket.
- A regra do Cofre entra junto com o módulo do Cofre.
- `cofre-isolado` restringe os imports do Cofre às cascas, proíbe dependências dele com outros módulos e recusa os registros de busca, Painel, avisos, trabalho, vínculos e assistente. Outros módulos não acompanham mudanças do Cofre, e referências identificáveis às tabelas ficam nele e na migração própria. A revisão cobre nomes calculados em tempo de execução.

Testar: `pnpm vitest run config/fronteiras`.
