# MC30-02 — relatório para decisão

Base: `junta/leva-478`, acrescida da conferência das referências. Os resultados abaixo foram informados pelo Maestro; a verificação desta alteração ainda precisa rodar no GitHub.

| Critério | Prova | Situação |
|---|---|---|
| Inventário e acesso entre contas | `inventario-mc30-02.test.ts` e `acesso-cruzado.banco.test.ts`: tabelas com amostra, consultas e comandos declarados. A tentativa alheia é comparada com ausente mesmo sem controle positivo; para contar uma consulta própria com identificador como positiva, o resultado deve diferir do ausente. | São 316 entradas, com 316 tentativas alheias e 191 controles positivos na matriz. As 125 restantes têm casos A/B referenciados; a execução de um caso corrigido ainda está pendente. |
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

Na prova `foco-alheia-6`, as **316 de 316 entradas** tiveram tentativa alheia, sem vazamento observado. Os controles positivos foram **87 de 97 consultas**, **5 de 16 consultas de fora ou pelo corpo** e **99 de 203 comandos**. O exemplar corrigido do plano passou em 93 testes de eliminação e restauração, segundo o resultado recebido.

Das **316 entradas**, **191 têm controle positivo na matriz** e as **125 restantes têm caso A/B referenciado; nenhuma está sem referência**. O teste confere o arquivo, o nome da entrada e o caso citado e compara a lista com as exclusões observadas. Nos casos parametrizados, o nome de cada comando aparece na lista de parâmetros e o caso indicado é a função comum que os exercita.

O Maestro informou que os grupos rotina, guarda e Google passaram com 20/20, 11/11 e 12/12; trabalho teve 10/11, com `alterarVinculoDaTranscricao` corrigido e ainda em prova. Assim, **zero sem caso apontado não significa zero provas pendentes**: essa correção e a conferência das referências neste commit aguardam resultado do GitHub.

As operações privadas percorridas apenas por sondas negativas não integram o saldo com controle positivo; uma recusa por entrada inválida não demonstra isolamento. A guarda de janela da ponte protege a entrega da resposta, e os testes citados não provam isoladamente todos os efeitos anteriores à resposta; a operação privada de copiar para a área de transferência tem caminho próprio na casca.

A avaliação externa depende de decisão do responsável sobre autorização, orçamento e escopo. Se aprovada, é preciso contratar uma pessoa especialista independente e combinar as condições do ensaio. Nenhuma avaliação externa foi contratada ou medida nesta entrega.
