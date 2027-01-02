# `@app/clickup`

Traz, por uma conexão autorizada, tarefas atribuídas à pessoa. O estado continua no ClickUp: situação, prazo e descrição só mudam lá por uma operação que a pessoa confirma ([ADR 0109](../../docs/adr/0109-alteracao-de-tarefa-no-clickup.md)), com a permissão `alterar_tarefas`. A montagem fornece as portas de autorização e o transporte; nesta etapa, a aplicação registra apenas o simulador. Como origem de tarefas, lê a cópia local na transação do pedido, atrás de um ponto de volta, com prazo de 2 s.

Quem conecta, ou pede "Trazer minhas tarefas", escolhe tudo o que a chave alcança: a busca de espaços leva o pedido `trazer` e, ao terminar, marca os espaços e listas e põe as cargas na fila. Escolher é filtro opcional ([ADR 0145](../../docs/adr/0145-chave-do-clickup-dentro-do-aplicativo.md)).

- `dominio.ts`: regras puras de carga, deduplicação e agrupamento inicial das situações.
- `contrato.ts`: formatos de consulta e da tarefa recebida.
- `servidor.ts`: descoberta, escolha, fila e projeção de origem. Uma página é gravada por transação; a última substitui a cópia confirmada. Geração, conexão e identificador da carga são conferidos antes de publicar. Uma espera do provedor agenda a próxima tentativa sem consumir as tentativas de erro.
- `lib/alteracao.ts`: releitura pela fila, proposta da mudança e a consulta da janela. `lib/alterar.tsx` é a janela, e `lib/apresentacao.ts`, o que ela mostra em cada situação.
- `interface.tsx`: o conteúdo do detalhe de conexão e o botão de alterar, recebidos por composição; não conhece o módulo de Conexões.
- `lib/busca.ts` e `lib/busca-tela.tsx`: encontrar qualquer tarefa sem trazê-la, por título (nos espaços escolhidos) ou identificador. Nada é guardado.
- `interface.tsx`: conteúdo do detalhe de conexão, recebido por composição; não conhece o módulo de Conexões.

A delegação usa a mesma confirmação da alteração: apresenta os nomes fornecidos pelo ClickUp, quem sai, entra e fica. A tarefa permanece marcada como pendente até a origem confirmar; uma carga concorrente não a retira e uma carga anterior à confirmação é abandonada. Se a pessoa continua responsável, ela permanece na lista. A lista de participantes obtida para a escolha vale dez minutos para propor e é apagada na limpeza diária depois de um dia; também sai com o projeto e com a conta. O ClickUp fornece nomes de exibição, que podem não ser nomes civis completos. O histórico só mostra destinatários e link após consultar o acesso atual. A decisão está no [ADR 0122](../../docs/adr/0122-delegacao-clickup-projeto.md).

O vínculo local é único por titular, espaço de trabalho e tarefa externa. Cada conexão guarda seu acesso separadamente; desconectar apaga sua cópia e preserva o vínculo. As tabelas usam filtro do titular e política por linha e participam da exclusão da conta.

Na cópia da pessoa saem o que ela reconhece: as tarefas trazidas, os identificadores que as ligam às anotações, a ordem pessoal, os grupos de situação e os espaços e listas escolhidos. Ficam fora os pedidos de descoberta, as cargas e as páginas em andamento: são material de trabalho da sincronização, temporário, como as páginas do Google, e o que importa sai depois de publicado.

A ordem pessoal do Quadro fica em tabela própria por titular e vínculo, e é incluída na exportação e na exclusão da conta. O detalhe de leitura mostra espaço, lista e link seguro da origem. As capturas dos dois temas aguardam a fase final; os testes de API, banco e tela não foram executados neste Mac.

Testes: `pnpm vitest run packages/conectores/tests/clickup.test.ts modules/clickup/tests apps/web/tests/clickup-persistencia.banco.test.ts apps/web/tests/clickup-integracao.banco.test.ts packages/conectores/tests/clickup-escrita.test.ts apps/web/tests/clickup-alteracao.banco.test.ts`; roteiro: `pnpm --filter @app/web conexoes:testar -- clickup.spec.ts`.
Testes: `pnpm vitest run packages/conectores/tests/clickup.test.ts modules/clickup/tests apps/web/tests/clickup-persistencia.banco.test.ts apps/web/tests/clickup-integracao.banco.test.ts`; roteiro: `pnpm --filter @app/web conexoes:testar -- clickup.spec.ts`.

Avisos do simulador são conferidos nos bytes recebidos e servem apenas para agendar uma releitura autorizada. A gravação e o trabalho são confirmados juntos; duplicatas e sequências antigas são ignoradas. A chave do canal fica cifrada e é removida com ele. A conferência periódica do simulador ocorre a cada 15 minutos e recria canais suspensos. Enquanto o canal existir ela se remarca: com a conexão parada, cada volta espera mais, até um dia, e autorizar de novo ou religar a área a traz para já. Uma carga só existe enquanto há trabalho que a termine. Desativar o ClickUp apaga o canal e a chave. Os avisos recebidos saem em trinta dias, e a conferência não pede outra carga da mesma conexão antes de um minuto. A entrada anônima só alcança a função que devolve o titular do canal, no esquema `channel_entry`. Interoperabilidade e latência reais não foram medidas. A perda de acesso à última conexão retira a tarefa da lista e preserva seus registros locais, com aviso genérico à pessoa. Corpo, assinatura e chave não entram no diagnóstico.

Testes adicionais: `pnpm vitest run packages/conectores/tests/clickup-avisos.test.ts modules/clickup/tests/recebimento.test.ts apps/web/tests/clickup-avisos.banco.test.ts apps/web/tests/clickup-conferencia.banco.test.ts apps/web/tests/conexoes/ao-autorizar.banco.test.ts apps/web/tests/clickup-integracao.banco.test.ts infra/recuperacao/tests/banco.banco.test.ts`.
A pessoa pode desativar o ClickUp em Ajustes: param os comandos, a busca, a carga na fila e a escolha na conexão; o que já veio segue legível.


Anotações particulares usam tabela e versão próprias, por titular e vínculo; não saem ao ClickUp e participam da cópia e exclusão. Comentário e criação são propostos pela operação confirmada, com texto preservado e consulta de responsáveis e campos obrigatórios. O conector envia uma única vez e, sem resposta, pede conferência manual; a correspondência textual não prova que um comentário foi escrito. Campos obrigatórios de texto, número, escolha única, etiquetas, data, caixa de marcar, dinheiro, endereço, e-mail e telefone são pedidos antes de propor. Relação, local, fórmula e arquivo são recusados com o nome do campo e orientação para a origem. Os nomes de responsáveis e acompanhantes recebidos na leitura ficam apenas na proposta; quando a origem não os informa, a janela diz isso. Ver [ADR 0121](../../docs/adr/0121-publicacao-no-clickup.md).

Provas acrescentadas (não executadas neste Mac): `packages/conectores/tests/clickup-publicacao.test.ts`, `apps/web/tests/clickup-anotacao.banco.test.ts` e `apps/web/tests/clickup-alteracao.banco.test.ts`.

A capacidade `clickup.anotacoes` autoriza o aplicativo a ler e alterar anotações e consultar opções; `clickup.ler` permite ao agente de fora apenas a projeção delegada das tarefas trazidas. Uma concessão antiga do aplicativo precisa incluir a nova capacidade no aceite.

A volta pelo histórico propõe somente acrescentar a identidade da conexão; o conector a confere novamente antes de enviar. Ao confirmar a volta, o serviço agenda uma carga respeitando o intervalo mínimo de 60 segundos da conexão; a cópia pessoal recebe a tarefa quando ela é confirmada.

## App local do Mac

No app local não há serviço: `local.ts` guarda tudo no banco do Mac, roda a busca e a carga com o app aberto e só envia o que a pessoa confirmou. Quem fala com o ClickUp é o Swift, pela `PortaDoClickUp` do `contrato.ts`; a chave fica no Chaveiro e não volta à página ([ADR 0153](../../docs/adr/0153-clickup-no-app-local.md)). Testes: `modules/clickup/tests/porta-local.test.ts` e `apps/mac/tests/clickup-no-mac.test.ts`, com ClickUp e Chaveiro de faz de conta.
