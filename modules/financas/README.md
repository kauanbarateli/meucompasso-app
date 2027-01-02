# Finanças

Conta a pagar com baixa, valor a receber, repetição, contas bancárias, lançamentos, saldo e valores ocultos. O registro é manual: nenhum dinheiro é movido. O módulo não usa outro.
Orçamento, metas, gastos por semana e por mês, cartão com parcelas e faturas.

## Portas

- `dominio`: valor digitado, vencidas, totais do mês, ordem do Painel, saldo, resultado, previsto e gastos por período.
- `contrato`: formatos dos comandos e das respostas.
- `interface`: `TelaFinancas` (contas, lançamentos, gastos, orçamento, metas e cartões), `blocoDeContasAPagar` e `blocoDeOrcamento`.
- `servidor`: `criarFinancasNoServidor({ ids })` e `contasParaAvisos`, com que o aplicativo liga a conta a pagar à Central.
- `local`: `montarAreaDeFinancas` e `lancamentosParaBusca`, as Finanças no app sem conta.

## Regras

- **Só no aplicativo.** Nenhum cliente de fora alcança o dinheiro até o ticket dos agentes (MC26-01).
- **Valor é centavo inteiro**, de R$ 0,01 a R$ 9.999.999,99.
- **A baixa é uma só.** Pagar é uma edição da conta, e o pagamento vai para linha própria, com o valor e o dia. Desfazer encerra a linha, sem apagar.
- **O tipo do registro é `contaapagar`**: "conta", sozinho, é a conta do Meu Compasso.
- **Saldo se calcula** do saldo inicial e dos lançamentos; previsto não entra. Sem conta bancária é "sem saldo".
- **Baixa e lançamento** nascem e se desfazem na mesma transação; o identificador é o mesmo.
- **Baixa já feita:** dois aparelhos com os mesmos dados recebem aplicado, mas só o primeiro grava. O segundo não oferece desfazer uma mudança que não fez. Repetir a mesma operação recebe o mesmo recibo.
- **Desfazer a baixa** exige a versão da conta que a pessoa viu. Editar o lançamento de uma baixa ativa atualiza também a versão da conta e seu diário; um desfazer antigo pede nova conferência, e a pessoa pode desfazer depois de reler.
- **Valores ocultos:** a preferência é da conta, e a resposta não traz número, nem a forma do gráfico.
- **Gasto** é a saída já paga, no dia do pagamento, no fuso da conta. Transferência, previsto e excluído não entram.
- **A soma dos gastos existe uma vez:** o banco soma por dia e categoria, e `gastosDoPeriodo` monta o resto. A tela não soma.
- **Semana** são os sete dias com hoje, contra os sete anteriores. **Mês** vai até hoje, e a comparação só até onde o anterior tem dia.
- **Nome e valor** não vão para recibo, diário, erro nem diagnóstico.
- **Excluir** pode ser desfeito por 30 dias. Conta a pagar já paga que se exclui mantém o lançamento, que passa a poder ser excluído.
- **Paga não muda de valor**, e a baixa leva o valor que a pessoa viu.
- **Repetição:** a regra gera contas comuns, até 12 meses adiante, pela fila. O paga e o ajustado à mão não mudam.
- **A receber** é previsão: a baixa cria a entrada. Não avisa.
- **Resumo:** mostra a próxima fatura e o saldo após ela pela consulta de cartões; sem cartão a fatura é zero, sem conta bancária não há saldo e valores ocultos continuam ocultos.
- **Cartão:** compra não é gasto; o gasto nasce do pagamento, pelas categorias das compras. A fatura se calcula dos itens e das partes dos pagamentos, sem total guardado.
- **Fatura** leva o nome do mês em que vence. Compra no dia do fechamento cai na seguinte. Dia 29 a 31 em mês curto é o último dia.

As decisões estão nos ADRs 0080, 0087, 0088, 0091, 0092, 0129 e 0138.

## No app sem conta

As consultas e os comandos são os do contrato, com as regras de `dominio` e um teste de paridade com o serviço. O que difere:

- **Cada ação é uma gravação só:** entra inteira ou não entra.
- **Repetição:** sem fila, a regra é conferida na gravação de quem a muda e ao abrir o app, até 12 meses adiante.
- **Excluídas:** ficam até a pessoa esvaziar (`financasExcluidas`, `esvaziarFinancasExcluidas`). Conta bancária, cartão e orçamento não se excluem.
- **Importação de extrato:** o arquivo cujo resultado passa do que cabe numa gravação (perto de 900 KB) é recusado inteiro, com `extrato_grande_demais`.

## Leitor OFX

`lerExtratoOfx` recebe bytes em memória e devolve a identidade do banco e da conta e as linhas de um único extrato bancário, sem salvar arquivo nem acessar rede. Aceita OFX 1 em SGML e OFX 2 em XML, UTF-8, Windows-1252 e UTF-16 com marca ou padrão de bytes reconhecível. Um cabeçalho de DTD externo é ignorado; declaração ou uso de entidade não reconhecida é recusado. Moeda diferente de BRL, mais de 2 MB, mais de 5.000 transações ou estrutura ambígua são recusados. A data é o dia civil escrito no arquivo; o horário e o deslocamento não mudam esse dia. Valores são lidos em centavos inteiros com o sinal do OFX. Cada linha mantém seu FITID; ausente ou repetido no arquivo, a identidade é marcada como não confiável e nenhuma ocorrência é descartada. As linhas são numeradas na ordem das transações, começando em um; problemas de data, descrição ou valor são indicados por linha. A conferência compara FITID confiável por instituição, agência, conta, dia e valor; identificadores ausentes, repetidos ou incompatíveis recuam para a mesma regra do CSV. A identidade divergente recebe aviso. A primeira importação em OFX guarda a identidade na conta bancária, e as seguintes não a trocam.

A estrutura e os campos seguem a [especificação OFX 2.2 da Financial Data Exchange](https://www.financialdataexchange.org/common/Uploaded%20files/OFX%20files/OFX%202.2.pdf), consultada em 27/12/2026. Testar: `pnpm vitest run modules/financas/tests/ofx.test.ts`.

## Extratos

CSV e OFX são lidos no serviço, em memória, com limite de 2 MB e 5.000 linhas. O arquivo original não é guardado, e tudo é reservado ao aplicativo. A prévia (`POST /api/v1/extratos/previa`) mostra erros, marca o que já foi importado e sugere vínculos; com valores ocultos não entrega linhas.

**Confirmar** (`importarExtrato`) cria um lote. Vão o arquivo, o formato, as colunas do CSV e uma escolha por linha (`criar`, `vincular` ou `ignorar`). Sem escolha, a linha nova é criada; o provável vínculo pede escolha. O serviço refaz a prévia sob a trava do titular, e o lote inteiro entra ou nada entra:

- o que já foi importado não repete, e um lote sem nada novo é recusado (`extrato_ja_importado`);
- mesmo texto e valor com outro FITID, na mesma conta do banco, é provável vínculo, e não linha conhecida;
- são candidatos a vínculo, com o mesmo valor e até três dias: o lançamento da conta, inclusive o já importado que nenhuma linha deste arquivo reconheceu; a transferência, negativa na origem e positiva no destino; o que foi pago ou lançado sem conta bancária (a transferência não); e a conta a pagar ou receber em aberto;
- a prévia mostra todas as do próprio dia, até 20, e mais até cinco dos outros dias, a começar pelo mais perto;
- cada opção da prévia traz `description`, `account_id` e `origin` (`conta_em_aberto`, `conta_paga`, `lancamento`, `transferencia` ou `importado`, o que outra importação desta conta já contou);
- vincular a uma conta em aberto registra a baixa na data da linha, e não cria outra saída;
- vincular a um lançamento só liga os dois. O que não tinha conta bancária recebe a do extrato;
- linha com erro fica de fora e é contada.

**Reverter** (`reverterExtrato`) desfaz só o que o lote fez. Ficam o lançamento feito à mão, o vínculo que já existia, o que a pessoa editou depois e o que outro registro passou a usar. A conta bancária que o vínculo deu sai, se o lançamento não mudou depois. O que ficou só porque outro extrato segurava sai quando o último deles é revertido, pela mesma regra: a ordem das reversões não muda o resultado. Repetido, responde aplicado sem mudar nada.

A linha revertida perde a descrição e os identificadores do banco. A que fica conserva os dois e diz o motivo (`alterado`, `fatura` ou `outro_extrato`). O lançamento excluído pela reversão segue a regra de qualquer exclusão, com o texto, até a limpeza. Sem outro extrato valendo com aquela identidade do OFX, a conta bancária a esquece: assim a importação na conta errada não deixa o arquivo certo divergente.

A busca geral pode encontrar lançamentos pela descrição, somente no aplicativo e quando os valores não estão ocultos. Ela não lê nem indexa valor ou saldo; o resultado abre o lançamento no mês correspondente.

As janelas com campos de escrita perguntam antes de descartar alterações; os passos da fatura conservam os campos ao voltar. Orçamento e metas mantêm a edição aberta durante releituras e cobrem seus valores quando necessário. A proteção usa memória da janela e não grava os dados no navegador.
**O que aconteceu** vem de `importacoesDeExtrato`, pela conta bancária: as colunas lembradas e os lotes, com as contagens (gravados, vinculados, baixas, conhecidos, com erro, ignorados, desfeitos) e as linhas mantidas depois de reverter. O recibo não traz nada disso.

Os lançamentos e as contas tocados chegam ao diário pelos efeitos depois da gravação ([ADR 0138](../../docs/adr/0138-efeitos-depois-da-gravacao.md)). No Mac, confirmar e reverter precisam de internet. A tela pede uma decisão em cada provável vínculo, mostra primeiro os do mesmo dia e permite percorrer com rolagem todas as opções retornadas, mostra as contagens do lote e confirma antes de desfazer. Se a resposta se perder, relê a lista para verificar se o lote entrou.

Provas escritas: `pnpm vitest run modules/financas/tests/extrato.test.ts modules/financas/tests/ofx.test.ts apps/web/tests/extrato-dados.banco.test.ts apps/web/tests/previa-extrato.banco.test.ts apps/web/tests/extrato-importacao.banco.test.ts`, os testes da ponte do Mac e os roteiros `financas-extrato.spec.ts` e `financas-extrato-memoria.spec.ts` (os cinco tipos de vínculo e navegação entre escolhas). Não foram executadas neste andar.

A porta de interface fornece a montagem da primeira conta a pagar, com valor e vencimento conferidos pelo contrato existente.
