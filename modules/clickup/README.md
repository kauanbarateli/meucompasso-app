# `@app/clickup`

Traz, por uma conexão autorizada, tarefas atribuídas à pessoa. O estado continua no ClickUp: este módulo não envia alterações à origem. A montagem fornece as portas de autorização, a leitura de Tarefas em transação própria e o transporte; nesta etapa, a aplicação registra apenas o simulador.

- `dominio.ts`: regras puras de carga, deduplicação e agrupamento inicial das situações.
- `contrato.ts`: formatos de consulta e da tarefa recebida.
- `servidor.ts`: descoberta, escolha, fila e projeção de origem. Uma página é gravada por transação; a última substitui a cópia confirmada. Geração, conexão e identificador da carga são conferidos antes de publicar. Uma espera do provedor agenda a próxima tentativa sem consumir as tentativas de erro.
- `lib/busca.ts` e `lib/busca-tela.tsx`: encontrar qualquer tarefa sem trazê-la, por título (nos espaços escolhidos) ou identificador. Nada é guardado.
- `interface.tsx`: conteúdo do detalhe de conexão, recebido por composição; não conhece o módulo de Conexões.

O vínculo local é único por titular, espaço de trabalho e tarefa externa. Cada conexão guarda seu acesso separadamente; desconectar apaga sua cópia e preserva o vínculo. As tabelas usam filtro do titular e política por linha e participam da exclusão da conta.

Na cópia da pessoa saem o que ela reconhece: as tarefas trazidas, os identificadores que as ligam às anotações, a ordem pessoal, os grupos de situação e os espaços e listas escolhidos. Ficam fora os pedidos de descoberta, as cargas e as páginas em andamento: são material de trabalho da sincronização, temporário, como as páginas do Google, e o que importa sai depois de publicado.

A ordem pessoal do Quadro fica em tabela própria por titular e vínculo, e é incluída na exportação e na exclusão da conta. O detalhe de leitura mostra espaço, lista e link seguro da origem. As capturas dos dois temas aguardam a fase final; os testes de API, banco e tela não foram executados neste Mac.

Testes: `pnpm vitest run packages/conectores/tests/clickup.test.ts modules/clickup/tests apps/web/tests/clickup-persistencia.banco.test.ts apps/web/tests/clickup-integracao.banco.test.ts`; roteiro: `pnpm --filter @app/web conexoes:testar -- clickup.spec.ts`.

A pessoa pode desativar o ClickUp em Ajustes: param os comandos, a busca, a carga na fila e a escolha na conexão; o que já veio segue legível.
