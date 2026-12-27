# A Agenda lê os títulos de Tarefas

**Decisão.** Uma reserva guarda o identificador da tarefa e seu próprio horário. A Agenda lê o título atual pela porta de servidor de Tarefas, no titular da sessão. O vínculo não é uma cópia da tarefa e mover a reserva preserva o prazo. A mesma leitura atende a semana e o Painel. Uma tarefa concluída continua visível. Uma tarefa excluída ou fora do titular não vem na leitura e a reserva fica oculta. Restaurar a tarefa torna a mesma reserva visível novamente.

A validação da criação e do movimento usa a porta de Tarefas dentro da transação do comando da Agenda. A projeção agrupa identificadores e lê até 500 por chamada. A composição Web registra o bloco no Painel e envia a ação de reservar ao detalhe de Tarefas. Tarefas e Painel recebem os registros da casca.

A reserva ocupa uma linha da tabela da Agenda, distinguida pelo identificador da tarefa na definição. O identificador da linha é único no titular para eventos e reservas. A API trata as duas entidades pelos comandos próprios e mantém a política por linha da Agenda. Os títulos não entram no registro da reserva nem no diagnóstico da projeção.

**Limite.** Se a tarefa for apagada de vez pela limpeza, a reserva fica oculta e seu horário continua nos dados da Agenda da conta. A Agenda não decide o prazo de limpeza de Tarefas.

**Acesso delegado.** Títulos pertencem a Tarefas. A sessão que pode ler a Agenda mas carece de `tarefas.ler` recebe somente o intervalo ocupado da reserva na semana, no Painel e no detalhe. A identificação da tarefa e o título ficam de fora, assim como os demais campos do vínculo. Essa condição vem da sessão autorizada pelo serviço. A Agenda ainda verifica pela porta de Tarefas se o vínculo deve aparecer. No aplicativo, a sessão completa mantém a leitura do título.

Criar uma reserva exige `agenda.escrever` e `tarefas.ler`. Sem a segunda capacidade, a Agenda devolve a mesma recusa para qualquer identificador e encerra antes de consultar Tarefas. Mover ou excluir uma reserva própria exige `agenda.escrever` e o recibo preserva o sigilo do vínculo.

A consulta `reservasDaTarefa` exige `agenda.ler` e `tarefas.ler` e só lista horários ativos de tarefa visível ao titular. A janela consulta antes de oferecer outro horário após recarregar a página.

**Edição da série inteira.** Em Todos, a data exibida na janela é sempre uma ocorrência da série salva. A série só é deslocada quando a pessoa muda a data; editar apenas outros campos preserva a data da série. O início permanece no dia original ou depois dele. No mensal, o deslocamento segue os meses e o dia escolhido na janela. Por exemplo, mover 28 de abril para 1º de maio muda a regra para todo dia 1º, com 28 de março passando para 1º de abril. Ao trocar de semanal para mensal a partir de 24 de março, a regra passa a todo dia 24. O término mantém a data anterior, salvo se a pessoa a editar.

**Horário visto.** Um movimento leva o horário da grade como condição da operação. Se o horário mudou ou a ocorrência saiu da série, a transação devolve conflito. Um novo pedido de confirmação conserva o envelope enquanto o efeito estiver em dúvida, inclusive se o serviço responde que está indisponível.
