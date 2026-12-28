# 0126 · Regras pessoais que podem ser desfeitas

## Contexto

A pessoa quer autorizar de uma vez algo que hoje faz item por item, como transformar em tarefa o que ela promete nas reuniões de um calendário. O risco é o serviço criar demais sem ela perceber, ou fazer o que não se desfaz.

## Decisão

Quem é dono do registro declara o modelo da regra, em `regras` no contrato do módulo: o escopo que aceita, o que conta como candidato, como criar e como desfazer. O Assistente guarda a regra ligada e cuida do que vale para todas: autorização da fonte, limite do dia, histórico, desfazer e pausa. A montagem entrega os modelos ao Assistente, sem relação nova entre módulos.

O conjunto de modelos é fechado na montagem, e ela recusa o que não se desfaz e o que envolve o Cofre. Finanças, ClickUp, e-mail e Agenda externa não declaram modelo, então não há pedido que os alcance. Não existe regra escrita em texto livre.

O primeiro modelo é o das promessas em reunião, com calendário, nome com que a pessoa aparece e, se ela quiser, só o que tiver prazo. Só conta a fala de quem tem esse nome confirmado. A tarefa nasce pelas portas do ADR 0128, com o mesmo identificador do clique, e por isso a mesma sugestão processada de novo não vira outra tarefa.

A procura pedida por regra tem trabalho próprio na fila (`tarefas_regra`) e é conferida de novo antes do envio: regra desligada vale também para o que já estava na fila, e não se paga análise que ninguém quer. Quem perde a permissão da fonte fica suspensa.

Cada regra cria até 20 itens por dia, no fuso da pessoa; o que passa disso fica anotado, sem registro. Três execuções desfeitas em sete dias, contados desde que a regra foi ligada, pausam a regra. Suspensão, pausa, limite e análise que não saiu aparecem na central de avisos.

Desfazer tira só o que a regra criou e a pessoa não alterou. O que foi alterado fica, marcado como mantido.

## Consequências

As três tabelas novas entram na cópia e na exclusão da conta, na recuperação, no isolamento e no inventário. Uma regra é desligada, não apagada. O limite é por regra, e não pela conta.

O que dispara a análise é a chegada da transcrição: ligar um evento à mão depois disso não a dispara. A marca de que a tarefa veio de uma regra aparece na origem, no detalhe da tarefa; a contagem no Painel não foi feita. Quantas tarefas o fornecedor real acha ou inventa não foi medido.

## Correção de 27/12 (COR-MC25-03)

A regra não refaz o que a pessoa decidiu. A fala com recusa em qualquer revisão, com cadastro desfeito ou com cadastro à mão fica de fora, comparada pela fala e pela impressão do texto. Na tela, propor de novo continua valendo.

A procura pedida por regra envia à IA só as falas de quem tem o nome da regra, confirmado; sem nenhuma, nada é pedido nem pago. A regra não cadastra título sem palavra em comum com a fala: paráfrase assim fica na tela, para a pessoa escolher. Procura pedida à mão não aciona regra. A exceção é a chegada que encontrou essa procura em curso: a regra age quando ela termina.

A revisão que não mexe no que foi enviado, como a que só troca o nome de um falante, aproveita as sugestões e não paga de novo. Guardam-se o identificador e a impressão de cada fala enviada, sem texto.

O histórico não guarda o título: ele é lido na hora, nas sugestões guardadas ou na tarefa, e o mesmo vale para a cópia dos dados. Retirada a reunião, nada da fala sobra no histórico. O item guarda a versão com que a tarefa nasceu, e por ela o desfazer continua valendo.

Projeto, lembrete ou horário reservado ligados à tarefa contam como mexida. Cada módulo responde pelo que ligou, pela porta `ligadoA` do contrato, sem relação nova entre módulos. Hoje não há como ligar uma nota a uma tarefa; quando houver, o módulo dono declara a porta.

A análise que falha depois de pedida avisa, como a que nem saiu. O mesmo nome com outra maiúscula é a mesma regra.

Limite: a reunião retirada e reenviada à mão é outro documento. Recusas e cadastros ficam com o documento antigo, que saiu, e a regra pode criar de novo a tarefa de uma fala já decidida.
