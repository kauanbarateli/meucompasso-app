# Inventário de dados no contrato de módulo

**Confirmado.** Cada módulo entrega, em `inventario`, as suas tabelas com o que guardam, para quê, por quanto tempo, quem recebe e a natureza de cada coluna (`texto`, `identificacao`, `tecnico`). O campo é obrigatório, como `dadosDaConta`: módulo sem ele não compila. As tabelas do serviço são declaradas em `@app/servidor/inventario`, e `apps/` monta a lista, porque módulo não conhece módulo. Um teste compara a lista com o catálogo do Postgres já migrado.

- **Ameaça:** a política de privacidade deixar de falar de um dado que o produto passou a guardar.
- **Motivo:** quem cria a tabela é quem sabe o que há nela, e baixar os dados (LG-01) parte da mesma marcação.
- **Limite:** o teste cobre tabelas e colunas. Ele não confere se a frase diz a verdade, e não vê arquivos guardados fora do banco nem o que vai para o registro da hospedagem.
