# `@app/tarefas`

Promete criar, editar, excluir, concluir, reabrir e listar as tarefas de um titular, e mostrar o bloco "Tarefas de hoje" com a criação de tarefa. A Lista, o Quadro e a folha de detalhe abrem pela rota Tarefas. Com uma cópia conferida, o Painel do Mac cria, conclui e reabre tarefas sem internet. O Painel e a Lista mostram o estado do envio por tarefa. Uma correção feita enquanto a criação está sem resposta fica na fila após o envio original.

| Porta | Promete |
|---|---|
| `dominio.ts` | o tipo `Tarefa`, o que se recusa, a ordem da lista, o bloco de hoje e as escolhas de prazo |
| `contrato.ts` | campos aceitos por comando e consulta, e os limites |
| `local.ts` | o catálogo e as leituras da cópia; `areaDeTarefas`, os comandos e as quatro consultas gravando só no aparelho |
| `servidor.ts` | `criarTarefa`, `editarTarefa`, `excluirTarefa`, `concluirTarefa`, `reabrirTarefa`, `iniciarTarefa`, `pausarTarefa`, `cancelarTarefa`, `restaurarTarefa`, `moverTarefa`; `listaDeTarefas`, `detalheDaTarefa`, `tarefasDeHoje`; exportar e excluir os dados |
| `interface.tsx` | `JanelaDeTarefasDoPainel`, resumo com abertura para tarefas reais e criação; `ListaDeTarefas`, com visão, filtro e folha de edição no endereço, e `TarefasDeHoje`, o bloco do Painel, com a janela "Nova tarefa"; `PrimeiraTarefa`, o formulário do primeiro acesso; `ProvedorDeTarefas` e `ContadorDeTarefas`, a leitura e a vontade compartilhadas com o menu; `blocoDeTarefasDeHoje`, o registro com acompanhamento da leitura |

Capacidades: `tarefas.ler` e `tarefas.escrever`.

- A composição pode registrar origens de tarefas pela porta `servidor.ts`. Cada origem lê em sua própria transação, e falha ou demora não impede a lista própria. A origem marcada com `naTransacao` lê na transação do pedido, sem prazo do registro: ela mesma isola o que puder falhar ou demorar, e um erro do banco que escape dela recusa a consulta inteira. As origens marcadas assim são lidas uma de cada vez. Itens externos são identificados por origem e situação original e são somente de leitura na origem. A composição pode fornecer o comando de ordem pessoal e a gravação das posições de uma origem; o Quadro usa a mesma regra de posição para itens próprios e externos.
`interface.tsx` entrega as duas telas do que a fila do Mac deixa para a pessoa, `ResolverConflito` e `RascunhoRecuperado`, com os tipos de `@app/cliente/envio`: quem lê a fila é a casca. Nenhum lado vem marcado, e nada se descarta antes da escolha.

- `acoesExtras` registra ações na folha na ordem recebida. Cada ação recebe identificador e título; ações podem ocupar o rodapé, limitar-se a tarefas concluídas e pedir uma ação após o detalhe sair do histórico.
- `lerTitulosDeTarefas` lê até 500 títulos de tarefas visíveis do titular, incluindo concluídas.

## Invariantes

- Toda leitura e gravação filtra pelo titular, e o banco repete o filtro por política.
- O identificador vem do cliente e vale dentro do titular.
- Título com texto e até 200 caracteres; descrição até 10 mil; prazo é dia civil.
- A lista e o Painel usam a mesma classificação no fuso da conta. Atrasadas ainda estão em aberto. Uma concluída com prazo passado fica em Hoje até virar o dia e depois passa a Concluídas antes. Canceladas e excluídas têm filtros próprios.
- A lista ordena por prazo, hora e identificador. Hora ausente vem por último no dia. A tela mostra até 100 linhas por grupo e pode mostrar mais sob demanda.
- Lista e Quadro usam a mesma consulta e preservam o filtro no endereço. O Quadro agrupa pausadas em Em andamento e mostra as 20 conclusões mais recentes antes de “Ver mais”.
- O comando de mover leva a coluna de origem e confirma situação e posição juntos. Quando origem e destino coincidem, altera só a ordem e conserva a situação atual e a data de conclusão. Na troca de coluna há conflito quando a coluna atual não é a origem nem o destino vistos no pedido; reordenar na mesma coluna preserva a situação atual sem conflito. Prazo e prioridade continuam os mesmos.
- O aplicativo é o único que move no Quadro, pois o pedido altera a ordem pessoal. Clientes de fora continuam usando os comandos de situação da tarefa.
- A posição pertence ao titular. Tarefas antigas usam o identificador como posição virtual. Quando as posições vizinhas não deixam espaço, só a coluna de destino é espaçada de novo. A exportação usa números de ordem.
- A criação manda todos os campos: o serviço não completa o que a tela não mostrou.
- A tarefa nasce em aberto, na posição virtual correspondente ao seu identificador, entre as posições existentes. Iniciar, pausar, cancelar, concluir, reabrir, excluir e restaurar são comandos próprios, com recibo.
- Hora é opcional e exige dia; ao limpar o dia, a hora também é limpa. Uma escolha de conflito decide dia e hora juntos, inclusive quando apenas um deles foi alterado nos dois aparelhos.
- Excluir marca a tarefa por 30 dias, preservando identificador e histórico de versão; restaurar retorna a mesma tarefa. Depois do prazo, a limpeza do serviço a remove.
- A exclusão só é aplicada à versão vista. Nas edições, campos independentes se combinam e o mesmo campo alterado em dois lugares gera conflito. A folha confere a versão antes de salvar e conserva os valores da pessoa até a confirmação.
- A folha lateral guarda no endereço só o identificador. Usa o histórico compartilhado para voltar, protege o envio em andamento e devolve foco e posição à lista.
- Vale o último clique: enquanto a resposta não chega, a tela mostra a última vontade e a envia depois, se ainda for diferente. Nunca há dois comandos da mesma tarefa no ar. Se o envio falha, a tela volta ao que o serviço tem e diz.
- A resposta das tarefas de hoje é validada pelo contrato antes de alimentar a tela e o contador; formato inválido vira falha de leitura.
- Voltar pelo histórico fecha a janela Nova tarefa; avançar não a reabre. Durante um envio, a janela continua aberta até a resposta.
- O contador do menu usa a mesma leitura e a mesma vontade do bloco; conta as abertas de hoje e as atrasadas, e desaparece em zero ou quando a leitura falha.
- "Hoje" é o dia do fuso da conta, nunca o do computador.
- Com o Painel aberto, o bloco vira o dia à meia-noite da conta. Sem resposta do serviço, vira com o que já tem e avisa que não atualizou.
- "Hoje" e "Amanhã" viram um dia no envio, com o relógio que a casca corrige pelo do serviço. Reenviar não muda o dia, e a confirmação diz o que foi gravado.
- O bloco de hoje traz o que vence hoje e o que venceu antes e segue em aberto, com "Atrasada". A atrasada concluída hoje, no fuso da conta, fica no lugar como "Feita" e pode ser reaberta até o dia virar; concluída em outro dia, não aparece. A fração de concluídas no Painel soma as conclusões feitas hoje no fuso da conta, inclusive as atrasadas.

Ao recarregar, a releitura pode chegar antes de uma conclusão ainda em trânsito; a tela mostra o que o serviço respondeu e atualiza na próxima leitura.
A entrega durável de mudanças entre recargas é parte do MC02-04.

## Recarregar entre salvar e confirmar

- O navegador guarda só o identificador aleatório da tarefa a caminho, no armazém da aba. Nem o texto, nem a conta: nada dela fica no navegador, e o formato antigo, que a trazia, é apagado ao ser lido.
- Quem confere o dono é o serviço. Com outra conta a pergunta responde não encontrado, e nada aparece. Não encontrado não apaga: o envio antigo ainda pode chegar, e é o mesmo identificador que evita a tarefa em dobro. Outra conta que o reutilize cria o registro dela: o identificador vale por conta no banco.
- Ao voltar, a tela pergunta pela tarefa. Se existe, confirma. Se não, o próximo envio usa o mesmo identificador, para o envio atrasado e o novo não virarem duas. O atrasado que chega depois é recusado.
- Sabida a tarefa antiga, pela pergunta ou pela recusa do envio novo, nada escrito é trocado sem aviso: campo vazio ou o mesmo título (sem contar espaços nas pontas) confirmam a antiga, com o prazo que ela tem; outro título mostra "Sua tarefa ‘…’ já foi salva." e o salvar seguinte cria outra, com identificador próprio. No primeiro acesso, se o campo tem foco e texto, a resposta avisa em vez de navegar, mesmo que o texto ainda coincida com o título anterior; salvar decide se confirma a antiga ou cria outra. Campo vazio confirma a antiga mesmo com foco.
- Salvar antes de a pergunta voltar espera por ela até 5 segundos. Passado isso, reaproveita o identificador: se o envio antigo tinha chegado, o novo é recusado e vale a regra de cima.
- Duplicar a aba copia o armazém. A trava do navegador (Web Locks) é só da aba viva que enviou: a cópia apaga o que herdou.
- Os identificadores somem quando o envio termina, em "Cancelar", em "Fazer depois", nas telas de entrar e de cadastro e na saída.
- Limite: Web Locks pedem contexto seguro (https ou localhost). Sem ele, nada é retomado.

## Banco

A migração `202612261090_posicoes_do_quadro.sql` cria a ordem por titular e tarefa. A posição sobrevive à exclusão recuperável e é apagada junto com a tarefa na exclusão definitiva. A regra e os pedidos concorrentes são exercitados por `tests/quadro.test.ts`, `tests/quadro.banco.test.ts` e o roteiro `tarefas-quadro.spec.ts`.

A migração `202612261000_detalhes_de_tarefas.sql` acrescenta hora e marca de exclusão e expande as situações. O banco exige dia para uma hora, e data de conclusão apenas para tarefa concluída. Os detalhes estão no [ADR 0030](../../docs/adr/0030-ciclo-da-tarefa.md).

Testar: `pnpm vitest run modules/tarefas` no Postgres local. Para tela, compile com `pnpm --filter @app/web roteiro:compilar` e rode `pnpm --filter @app/web roteiro tarefas.spec.ts tarefas-edicao.spec.ts tarefas-capturas.spec.ts tarefas-estados.spec.ts` pela fila. As capturas vão para `test-results/capturas-mc06-01`.

Na execução do Chromium no Mac, o controle nativo de data usou mês/dia/ano mesmo com o locale e `--lang=pt-BR`. O controle nativo de hora também manteve o espaço do período. O contrato grava dia civil e hora de 24 horas.

Na amostra local do Chromium a 1440 px, com 2.000 tarefas sintéticas no Postgres, passaram 77 ms do clique até a leitura da resposta e 91 ms até a primeira página ficar visível. A primeira página tinha 100 linhas. “Mostrar mais” levou o total visível a 200.

A cópia inclui a ordem escolhida no Quadro, sem expor as chaves internas de ordenação. **Ameaça:** omitir posições perde a organização; consultar sem titular expõe a de outra conta. **Motivo:** a exportação usa a leitura filtrada e a política por linha. **Limite:** a ordem e as tarefas são tipos com retratos separados e podem refletir instantes diferentes; a leitura da ordem materializa as tarefas do titular.

Uma redistribuição toca no máximo 500 cartões da coluna de destino e publica cada posição alterada no diário, na mesma transação, sem avançar a versão de conteúdo dos outros cartões.
A redistribuição de posições fora do diário de mudanças fica para MC06-03.

A consulta tarefasDoSeuDia retorna até seis tarefas abertas com prazo pela mesma regra, no serviço e na cópia local.

No aparelho, `areaDeTarefas` responde como o serviço, com a mesma validação e as mesmas regras. Nela, a excluída some da lista depois de 30 dias e não pode mais ser restaurada, mas continua no disco até alguém esvaziar as excluídas. No app local do Mac não há esse prazo (`montarAreaDeTarefas({ excluidasVencem: false })`): a excluída fica em Excluídas e pode ser restaurada até a pessoa esvaziar.

As janelas de criação e edição usam a peça comum de rascunho protegido da casca web. A edição preserva os valores vistos para comparação quando a tarefa muda; uma gravação sem confirmação não é anunciada como protegida. Senhas e confirmações ficam fora.

A Lista e o Quadro permitem selecionar tarefas e usar ações em lote pela porta de comandos. A seleção e as falhas ficam na tela; o acompanhamento por conta continua visível durante a troca de tela. Desfazer conclusão usa reabrir e os comandos necessários para voltar à situação anterior; uma etapa recusada mostra a última situação confirmada. No Quadro, desfazer movimento recupera a coluna e o vizinho de antes. Origens externas são separadas e pedem a confirmação própria. Recorrência de tarefas ainda não existe nesta base.
