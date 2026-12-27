# Finanças

Por enquanto, a conta a pagar: cadastro, baixa e desfazer. Saldo e lançamentos vêm no MC18-02, e a repetição, no MC18-03. O registro é manual: nenhum dinheiro é movido. O módulo não usa outro.

## Portas

- `dominio`: valor digitado, vencidas, totais do mês e ordem do Painel.
- `contrato`: formatos dos comandos e das respostas.
- `interface`: `TelaFinancas` e `blocoDeContasAPagar`.
- `servidor`: `criarFinancasNoServidor({ ids })` e `contasParaAvisos`, com que o aplicativo liga a conta a pagar à Central.

## Regras

- **Valor é centavo inteiro**, de R$ 0,01 a R$ 9.999.999,99.
- **A baixa é uma só.** Pagar é uma edição da conta, e o pagamento vai para linha própria, com o valor e o dia. Desfazer encerra a linha, sem apagar.
- **O tipo do registro é `contaapagar`**: "conta", sozinho, é a conta do Meu Compasso.
- **Nome e valor** não vão para recibo, diário, erro nem diagnóstico.
- Excluir pode ser desfeito por 30 dias.
