# Orçamento por mês e metas de economia

27/12/2026. Escrito com o ticket MC19-02; as provas ainda não rodaram.

## Decisão

- **Um orçamento por mês,** com os limites de todas as categorias numa linha só (`budgets`, única por titular e mês). Copiar do mês anterior é um comando, e a transação é a do comando: ou o mês inteiro grava, ou nada. Mudar abril não toca março. Desfazer devolve os limites que o mês tinha.
- **Categoria sem chave não tem limite.** Não há linha por categoria, nem limite zero.
- **O gasto não se guarda no orçamento.** É a soma dos gastos do MC19-01, pela regra de `modules/financas/dominio.ts`: o que se pagou no mês até hoje, pelo dia do pagamento.
- **Meta e aporte são registro à mão** (`savings_goals`, `goal_contributions`), fora de `ledger_entries`: não são gasto, não mudam saldo e não movem dinheiro.
- **Oculto, o serviço não soma nem manda número,** como no restante de Finanças ([ADR 0080](0080-lancamentos-saldo-e-valores-ocultos.md)).

## O que se perde

- Duas mudanças no mesmo mês ao mesmo tempo, em categorias diferentes, dão conflito: o comando compara os limites do mês inteiro.
- A meta não sabe de onde saiu o dinheiro. Quem quiser mover, lança à parte.
