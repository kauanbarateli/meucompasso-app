# A captura não conhece os destinos, e converter é uma operação só

**Situação.** Confirmado.

**Decisão.** `modules/captura` guarda o texto e, quando a pessoa decide, o tipo e o identificador do que ele virou. Não importa Tarefas nem Biblioteca. Cada destino é um registro que quem monta entrega a `criarCapturaNoServidor`: o nome, a capacidade, os campos que ele pede além do texto, o comando que o cria, o comando que o desfaz e a leitura dos títulos. A composição Web liga os dois de hoje, Tarefa e Livro. Conta a pagar, Nota e Estudo entram do mesmo jeito, sem mudar a captura. O mapa de módulos ganha `captura` sem relação nenhuma.

**Uma operação.** `converterCaptura` é um comando da própria captura, e o destino nasce pelo comando do módulo dele, na mesma transação e pelo mesmo caminho: recibo, número no diário e trabalhos. Não sendo aplicado o do destino, o da captura é recusado e nada muda. A capacidade do destino também vale: quem só pode capturar não cria tarefa por aqui.

Para isso o caminho comum ganhou duas declarações de um comando de edição. `jaCumprido` responde aplicado, na versão atual e sem gravar, ao pedido que outro aparelho ou outra tentativa já cumpriu: o segundo recebe o resultado do primeiro. `junto` dá o comando do outro registro. O identificador da operação dele sai do identificador da principal, e o recibo da principal impede que ele se repita.

**Destino reservado ao aplicativo** (27/12/2026, Conta a pagar). Dinheiro é reservado ao aplicativo, e um comando reservado só entra como segundo comando com três coisas juntas: ele declara `podeSerJunto`, a sessão é do aplicativo e a capacidade do aplicativo vale. As duas últimas são conferidas pela mesma função do pedido direto (`packages/servidor/lib/acesso.ts`). Faltando qualquer uma, nada é gravado. Só `criarContaAPagar` se declara, e por isso essa conversão não se desfaz pela captura: a conta se exclui em Finanças.

**Um destino.** As duas colunas ficam na linha da captura, preenchidas juntas ou vazias juntas, e um índice único impede que um registro venha de duas capturas. Não há chave estrangeira para o destino: excluir a tarefa ou o livro não leva a captura, e a leitura mostra o vínculo sem título. Toda leitura é do titular da sessão, e o identificador de outra conta não aponta para o registro dela.

**Desfazer** só vale com o destino como nasceu. Tarefa: o comando de exclusão parte da versão 1, e tempo reservado na Agenda recusa o desfazer. Livro: nenhum registro de leitura além do que nasce com ele, e o cadastro sai de vez, pelo comando `desfazerCadastroDeLivro`, da Biblioteca. A conferência e a exclusão acontecem na transação que trava o contador do titular, e por isso uma edição ao mesmo tempo chega antes e é vista, ou chega depois e não acha o registro.

**Texto longo.** O teto é o da descrição de uma tarefa, 10 mil caracteres. Vira título a primeira linha; o que não couber nele vai inteiro para a descrição. No destino Livro o texto continua só na captura, e a pessoa escreve o título.

**Sem rede.** Criar e converter entram na fila do Mac, nesta ordem, cifradas como as demais. A captura não entra na cópia recebida do serviço, que hoje traz só tarefas. Sem internet, a lista de pendentes mostra o que ainda não saiu deste Mac.

**Limite.** O que já foi enviado não aparece na lista sem internet. Trazer capturas para a cópia pede o recebimento com mais de um tipo, no serviço e no Swift.
