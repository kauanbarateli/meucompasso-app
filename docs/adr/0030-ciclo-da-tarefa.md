# 0030 · Um registro de tarefa para lista, detalhe e Painel

**Confirmada para MC06-01.** Lista, detalhe, Painel e contador leem a mesma tarefa. O titular da conta é a fronteira de acesso. O filtro por situação e a referência ao detalhe ficam no endereço. O texto da tarefa fica nos dados da conta.

O serviço carrega as linhas e o domínio monta a ordem e os grupos. O dia civil vem do fuso da conta. Hora é o horário de parede desse dia. Uma tarefa com prazo passado fica em Atrasadas enquanto aberta, em Hoje se concluída no dia da conta e em Concluídas antes a partir da próxima virada. O filtro de situação deixa as canceladas disponíveis fora dos grupos e exclui da lista normal as tarefas removidas. Projeções de outras origens entram pelo registro da casca, quando houver módulos que as forneçam.

Antes de editar, a folha lateral confere a versão. Mostra o que mudou e pede confirmação. Preserva os campos do rascunho que a pessoa alterou e, onde os dois lados divergem, espera uma escolha. O caminho único combina campos diferentes e detecta nova divergência entre a leitura e a gravação.

Excluir exige a versão que a pessoa viu. Marca a tarefa no próprio registro, preservando o identificador, a última edição e o avanço da versão. Restaurar remove a marca até 30 dias e pode suceder o recibo de exclusão com `after`. A exportação inclui a tarefa marcada, e a exclusão da conta remove todas as suas tarefas. A limpeza física usa o prazo do executor do serviço.
