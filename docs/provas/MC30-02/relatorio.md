# MC30-02 — relatório para decisão

Base: `5e9fce8ff`, acrescida deste fechamento. O Maestro informou 239 e 105 provas verdes nas levas 452 e 455, sem dado cruzado encontrado. O Maestro informou 70 casos verdes na leva 463. A lista fixa de exclusões deste ajuste ainda precisa rodar no GitHub; uma referência a teste não afirma que ele passou nesta versão.

| Critério | Prova | Situação |
|---|---|---|
| Inventário e acesso entre contas | `inventario-mc30-02.test.ts` e `acesso-cruzado.banco.test.ts`: tabelas com amostra, consultas e comandos declarados. A matriz só compara a entrada alheia quando o pedido próprio válido passa; em consultas com identificador, o resultado próprio deve ser diferente do ausente. | As matrizes anteriores estavam sem lacunas de tabela e consulta; o saldo com controle positivo depende da execução deste fechamento e das exclusões abaixo. |
| Rotas | `classificacao-rotas-mc30.test.ts` detecta rota não classificada; `evidencias-rotas-mc30.test.ts` liga famílias a arquivos e casos. Há pedidos reais nas famílias identidade, arquivos, comandos e consultas, conexões, Timbro e agentes. | Os casos citados têm os limites descritos na própria tabela; classificação não é execução nem prova de todos os parâmetros. |
| Ponte do Mac | `apps/mac/tests/inventario-ponte-mc30.test.ts` associa todo tipo e ação do contrato a caminho Swift e caso existente; caminhos incluem serviço autenticado, lote, conta, entrada, cópia, Drive, imagens, alertas, resumo, saída e janela. | A verificação das referências é nova. Casos representativos exercitam a guarda indicada; não demonstram cada efeito de cada ação nem toda troca em voo. |
| Falhas e retomada | `acesso-cruzado.banco.test.ts`, caso “uma consulta interrompida após a leitura não entrega dados parciais e pode ser repetida”; provas de comando, arquivos, trabalhos e exclusão nos testes correspondentes. | Há provas específicas de interrupção; efeitos de serviços externos são simulados. |
| Diagnósticos | `acesso-cruzado.banco.test.ts`, “os diagnósticos da montagem não recebem título, nome, endereço ou valor enviados”. | Marcadores sintéticos cobrem a montagem exercitada, não todos os possíveis campos de todos os provedores. |
| Exportação, exclusão e restauração | `exportacao-aceite.banco.test.ts`, `eliminacao-da-conta.banco.test.ts` e `infra/recuperacao/tests/banco.banco.test.ts`. | A restauração com todos os módulos passou na leva 402, segundo o resultado do Trilho. |
| Cofre | `apps/web/roteiro/cofre-regressao.ts` e as quatro leituras do Opus. | Cofre aprovado e bateria de privacidade verde, conforme resultado recebido. |
| Revogação | Casos e limites relacionados abaixo. | São provas de caminhos específicos, não de toda operação de cada fornecedor. |
| Fornecedores e prazos | `apps/web/tests/fornecedores.test.ts`, `textos.test.ts`, `packages/servidor/inventario.ts` e testes de limpeza. | Confrontam conectores, política e prazos do código; retenção praticada por terceiros não foi medida. |
| Carga com 25 pessoas | `infra/carga/README.md`; ensaio do Trilho. | Resultado não recebido nesta entrega; não se declara a meta de latência cumprida. |

## Revogações e prazos

| Revogação | Prova e limite do prazo |
|---|---|
| Sessão | `apps/web/tests/sessao.banco.test.ts`, “sair revoga o cookie anterior no próximo pedido e preserva a outra sessão”; 30 dias sem uso em `packages/servidor/identidade.ts:315`, limpeza de vencidos em `packages/servidor/inventario.ts`. |
| Aparelho | `packages/servidor/tests/aparelhos.banco.test.ts`, “o Mac renova depois de a pessoa sair do navegador, e encerrar o aparelho o recusa na hora”; 30 dias sem uso em `packages/servidor/identidade.ts:369`. |
| Timbro | `apps/web/tests/pareamento-timbro.banco.test.ts`, “isola a autorização por conta e revoga o aparelho mesmo no meio do envio”; usa acesso do aparelho. |
| Agente | `apps/web/tests/agentes.banco.test.ts`, “a proposta espera a pessoa, e revogar a cancela e corta o acesso”; propostas e histórico em `packages/servidor/lib/operacoes-regras.ts`. |
| Google | `apps/web/tests/conexoes/eventos-google.banco.test.ts`, “uma conta revogada para de consultar enquanto a outra continua”; remoção dos nomes sem autorização em `modules/conexoes/lib/inventario.ts`. |
| ClickUp | `apps/web/tests/clickup-busca.banco.test.ts`, “acesso retirado da conta pede para reconectar, sem dizer que a tarefa sumiu”; permissões em `modules/conexoes/lib/inventario.ts` dependem da remoção ou mudança informada pelo serviço. |

## Fora do saldo das matrizes e riscos

A lista de exclusões esperadas em `acesso-cruzado.banco.test.ts` começa com **0 entradas**, por decisão de preparar a apuração: isso não significa que existam zero exclusões reais. A prova compara tipo, módulo, nome e motivo com a lista observada e deve falhar enquanto houver diferença; a contagem real e os nomes aguardam o resultado do GitHub. Motivos possíveis: entidade da dona não semeada; entidade compatível ausente na conta de controle; campos sintéticos inválidos; comando próprio não aplicado; consulta própria recusada ou indistinguível de ausente; provedor simulado indisponível. Essas entradas não comprovam isolamento pela matriz, e precisam de massa ou prova específica.

As operações privadas percorridas apenas por sondas negativas não integram o saldo com controle positivo; uma recusa por entrada inválida não demonstra isolamento. A guarda de janela da ponte protege a entrega da resposta, e os testes citados não provam isoladamente todos os efeitos anteriores à resposta; a operação privada de copiar para a área de transferência tem caminho próprio na casca.

A avaliação externa depende de decisão do responsável sobre autorização, orçamento e escopo. Se aprovada, é preciso contratar uma pessoa especialista independente e combinar as condições do ensaio. Nenhuma avaliação externa foi contratada ou medida nesta entrega.
