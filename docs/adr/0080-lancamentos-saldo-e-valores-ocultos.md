# Lançamentos: o saldo se calcula, e o número oculto não sai do serviço

**Proposta.** Contas bancárias e lançamentos ficam no módulo Finanças. Nenhum saldo é guardado: ele é o inicial da conta mais os lançamentos até o dia de hoje, no fuso da conta. A transferência é um registro só, com origem e destino, e por isso não entra no resultado nem se desencontra.

A [baixa](0046-conta-a-pagar-e-o-pagamento-em-linha-propria.md) grava o pagamento e o lançamento na mesma transação, com o mesmo identificador; desfazer apaga os dois juntos. Enquanto o pagamento vale, o lançamento só muda de conta bancária e de categoria. A migração cria um lançamento para cada pagamento vivo, sem conta e sem categoria, e repetir não duplica.

Excluir uma conta a pagar já paga mantém o lançamento, porque o dinheiro saiu. Com a conta fora, ele passa a poder ser excluído, com desfazer, na tela e pelo serviço; valor e dia continuam os do pagamento registrado. Restaurar a conta com o lançamento já excluído desfaz a baixa: ela volta a pagar, e o lançamento não volta.

Enquanto o pagamento vale, o valor da conta a pagar não muda: quem quer corrigir desfaz, corrige e paga de novo. A baixa leva o valor que a pessoa viu, e um valor mudado é conflito. Sem valor (oculto), ela só vale sobre a conta como estava na tela.

Ocultar valores é preferência da conta. Ligada, as consultas não carregam números: saldo, resultado e totais voltam nulos, a lista do mês e os lançamentos voltam vazios, e no Painel fica o nome sem o valor. Esconder só na tela deixaria o número na resposta, no cache e na árvore de acessibilidade. Ao ocultar, a tela também apaga o que guardava antes de reler.

Guardar o saldo pronto pouparia a soma a cada leitura, mas cada edição, baixa e virada de dia teria de acertá-lo. Só vale com uma medida que mostre a soma pesando, e com prova de que nunca diverge.
