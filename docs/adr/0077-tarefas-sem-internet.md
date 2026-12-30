# Tarefas sem internet no Mac

**Proposta.** A Lista, o Quadro e o detalhe usam a cópia conferida da conta e o mesmo motor de sincronização. A tela envia à casca a tarefa que mostrou; a casca confere versão e valores contra a visão local antes de registrar. Uma tela antiga é chamada a conferir de novo. Mudanças posteriores de uma tarefa com fila seguem pelo motor mesmo quando a rede voltou, para não passar à frente das anteriores.

O movimento usa o mesmo `moverTarefa` do serviço, inclusive o objeto de coluna de origem, destino e âncora. O motor aceita valores JSON que sobrevivem à serialização, sem números não finitos nem objetos especiais. A leitura local projeta as operações pendentes por ordem para mostrar o Quadro; essas posições temporárias não alteram as posições confirmadas nem enviam uma redistribuição. O servidor calcula a posição definitiva.

Quando o servidor precisa redistribuir, toca no máximo 500 cartões da coluna de destino. Cada posição secundária alterada entra no diário com número próprio, na transação do movimento e sem elevar a versão de conteúdo da tarefa. O recibo pertence ao cartão movido. Um conflito de prazo apresenta dia e hora como uma escolha do mesmo aparelho; o que a pessoa viu dos dois campos acompanha a edição.

A pessoa pode desfazer uma exclusão só enquanto a operação ainda não saiu e nenhuma outra depende dela. Uma operação que pode ter chegado pede conferência. Dados continuam presos à conta que abriu a cópia. Tarefas externas e ações que precisam de rede não passam por essa escrita local.

As provas propostas entram pelo motor, pela API com Postgres local e pelo roteiro da tela do Mac; a paridade confronta a leitura local com a consulta do serviço. Os resultados de tipos, testes, roteiro e revisão são registrados na entrega, sem inferir sucesso pela existência dos testes.
