# Delegação do ClickUp nos projetos

A delegação usa a operação confirmada do ADR 0109. A conferência lê os responsáveis, a identidade e os membros da conta conectada. A pessoa vê quem sai, entra e permanece antes de confirmar. Uma resposta perdida mantém a tarefa como pendente até que a conferência prove a alteração; não há repetição automática.

O ClickUp chama a porta de servidor de Projetos para guardar, na transação da proposta, os identificadores necessários ao desfecho e os nomes das pessoas escolhidas. A porta de conclusão roda na mesma transação que registra a confirmação do provedor. A saída completa retira apenas o acesso da conexão que delegou. Outra conexão que ainda atribua a tarefa mantém a sua cópia. Permanecer entre os responsáveis também mantém a tarefa.

O vínculo externo fica separado dos vínculos de tarefas próprias, pois uma tarefa externa não é uma linha de `tasks`. O projeto conta a tarefa externa enquanto ela estiver disponível na lista pessoal. Após uma delegação completa, a tarefa sai do progresso; o projeto conserva apenas a data, os nomes das pessoas escolhidas e referências para tentar abrir o item. Não guarda título anterior. Sem confirmar o acesso à origem, o histórico mostra apenas a ocorrência e a data.

A lista de membros usada na escolha permanece temporariamente na cópia da tarefa: a leitura vale dez minutos, e a limpeza diária remove a lista após um dia. Excluir o projeto também remove essas listas ligadas a ele. Uma proposta incerta sobrevive à exclusão definitiva do projeto somente com identificadores técnicos, sem nomes; uma proposta encerrada sem confirmação sai na limpeza de até 33 dias. O ClickUp fornece o nome de exibição da conta (`username`), que pode não ser o nome civil completo; o app mostra o texto integral fornecido, sem completar ou adivinhar.

Os nomes são dados de terceiros: entram no inventário, na política e na exportação, e saem junto à exclusão definitiva do projeto ou da conta. A operação e o histórico não enviam nomes para o diagnóstico. A tela é online também no Mac. Não há filtro de delegadas nem cobrança automática.

A API do ClickUp atualiza os responsáveis com adições e remoções; a conferência usa a identidade e os membros do espaço de trabalho. Referências oficiais consultadas em 27/12/2026: [Update Task](https://developer.clickup.com/reference/updatetask), [Tasks](https://developer.clickup.com/docs/tasks) e [Get Task](https://developer.clickup.com/reference/gettask). A origem não oferece escrita condicional nem prazo medido para uma resposta perdida, conforme o ADR 0109.
