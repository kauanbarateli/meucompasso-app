# Conta a pagar: a baixa é uma edição, e o pagamento fica em linha própria

**Proposta.** Registrar o pagamento é editar a conta a pagar: o comando leva o dia, compara com o que a pessoa via e grava uma linha em `bill_payments` com o valor e o dia daquele momento. Um índice único deixa só uma linha viva por conta, e a baixa repetida, ou de dois aparelhos, converge. Desfazer encerra a linha e não a apaga.

No MC18-02, cada linha viva vira um lançamento de saída com o mesmo identificador, valor e dia, e o nome vem da conta a pagar; as encerradas não viram nada. Se o lançamento precisar durar mais que a conta a pagar, ele copia o nome na passagem: hoje apagar de vez a conta leva os pagamentos junto.

Guardar só "paga em" na própria conta bastaria para este ticket, mas perderia o valor pago quando a conta mudasse e o histórico quando o pagamento fosse desfeito.

A hora do aviso é um campo da conta a pagar, e não um pedido em Avisos: a [fonte](0044-avisos-pelo-relogio-de-parede.md) que o aplicativo liga diz a escolha. Finanças não usa outro módulo.
