# Cartão, parcelas e fatura

27/12/2026. Escrito com o ticket MC19-03; as provas ainda não rodaram.

## Decisão

- **Compra não é gasto.** O gasto nasce do pagamento, no dia do lançamento dele, pela mesma soma do MC19-01. O lançamento de um pagamento fica fora dessa soma: entram as partes, com as categorias das compras.
- **Nenhum total se guarda.** Guardam-se cartão, compra, itens (parcela, estorno, juros e ajuste), pagamento e as partes de cada pagamento. A fatura se calcula deles.
- **O item leva o mês e as datas da fatura em que entrou.** Mudar os dias do cartão só acerta as datas do que ainda não fechou; o mês não muda.
- **O pagamento quita da fatura mais antiga para a mais nova,** e divide o valor pelas categorias na proporção do que está em aberto. O centavo que sobra vai para a de maior valor em aberto e, no empate, para a primeira em ordem alfabética.
- **Crédito passa para a fatura seguinte** e é usado inteiro no primeiro pagamento dela. Fatura que o crédito zera conta como paga no vencimento, por regra de leitura, sem trabalho agendado.
- **Pagamento, partes e lançamento são uma transação.** O pagamento com lançamento novo usa o mesmo identificador nos dois; desfazer tira os dois. O lançamento que já existia só se solta. Enquanto o pagamento vale, valor, dia e categoria do lançamento não mudam, e ele não se exclui.
- **Quem paga leva o total em aberto que via.** Se mudou, o serviço recusa. Só com os valores ocultos ele não vem.
- **Juros têm categoria própria,** que só a fatura usa: conta no gasto e não tem limite no orçamento.
- **Compra com parcela paga não se apaga:** devolve-se por estorno. Fatura que já recebeu pagamento não perde item.

## O que se perde

- Cartão não se exclui nem se arquiva. Sem limite, pontos nem moeda estrangeira.
- A prévia das parcelas usa as datas das faturas que já existem e, nas outras, os dias atuais do cartão.
- Na lista de lançamentos, o pagamento aparece sem categoria, porque as categorias são das partes.
