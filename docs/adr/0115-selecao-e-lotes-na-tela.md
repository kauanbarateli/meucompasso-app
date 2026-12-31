# 0115 · Seleção e lotes na tela

## Decisão

A seleção pertence à tela. Uma ação prepara uma operação com identificador próprio por registro e usa o caminho único de comandos, com até quatro envios simultâneos. Não há comando de lote no serviço. Os envios interrompidos, sem resposta ou recusados são apresentados à pessoa; o texto dos registros não entra em diagnóstico. O Mac usa a fila existente. No Mac, Projetos usa a mesma porta de escrita local e informa quando o comando está guardado na fila.

Desfazer envia o comando inverso já existente apenas para registros cuja ação foi confirmada e apenas para o campo alterado. O valor deixado pelo lote é o valor observado no inverso. Uma mudança independente é preservada; divergência no mesmo campo recebe conflito e é listada. Em Notas, o comando de organização já exige a versão inteira vista para proteger o editor: ele também recusa mudanças em outro campo, e a nota é listada para conferir. Se o campo já tiver o valor do inverso, o caminho único pode aceitar a operação como já cumprida; não há histórico de alterações intermediárias por campo.

O lote de conclusão aceita tarefas a fazer, em andamento e pausadas. Concluídas e canceladas são listadas como não concluídas, sem alteração; canceladas não são reabertas pelo lote, para preservar um comando por registro.

Conclusão de tarefa usa reabertura: o serviço limpa a data de conclusão e conserva a posição existente. Se a situação anterior era em andamento ou pausada, os comandos existentes são enviados em sequência para recuperá-la. Se uma etapa for recusada, a tela informa a última situação confirmada e pede que a pessoa confira. O movimento no Quadro desfaz voltando à coluna e próximo ao vizinho anterior; a ordem na mesma coluna não conflita, e uma troca de coluna concorrente pode gerar conflito. A versão atual de Tarefas não possui recorrência própria. Quando houver tarefa repetida que já criou a próxima ocorrência, o lote não oferece um desfazer que deixe a próxima sem aviso: lista a tarefa como não desfeita e explica o motivo até existir uma inversão que a trate.

## Ameaça, motivo e limite

Uma operação em massa pode afetar itens errados, esconder uma recusa ou desfazer uma mudança alheia. A contagem, os recibos individuais e a comparação pelo campo evitam anunciar sucesso para o lote todo e evitam sobrescrever um valor divergente. A proteção segue a semântica de união do serviço: ela não identifica mudanças intermediárias que voltaram ao mesmo valor. Uma saída durante o lote não cancela o que já foi recebido; o que não saiu deve ser informado antes de fechar.


A decisão aceita dois limites dos comandos existentes: `organizarNota` recusa mesmo quando a mudança concorrente atingiu outro campo, e a nota é listada para conferência. No Quadro, a tela consulta a coluna antes do inverso; há uma janela entre essa consulta e o envio em que a coluna pode mudar. O serviço aceita que o cartão já esteja na coluna de destino e pode reordená-lo. Essa corrida é aceita nesta versão; não se altera o comando nem o núcleo.
