# MC30-02 — relatório para decisão

Base: `5e9fce8ff`, acrescida deste fechamento. O Maestro informou 239 e 105 provas verdes nas levas 452 e 455, sem dado cruzado encontrado. O Maestro informou 70 casos verdes na leva 463. A lista fixa de exclusões deste ajuste ainda precisa rodar no GitHub; uma referência a teste não afirma que ele passou nesta versão.

| Critério | Prova | Situação |
|---|---|---|
| Inventário e acesso entre contas | `inventario-mc30-02.test.ts` e `acesso-cruzado.banco.test.ts`: tabelas com amostra, consultas e comandos declarados. A tentativa alheia é comparada com ausente mesmo sem controle positivo; para contar uma consulta própria com identificador como positiva, o resultado deve diferir do ausente. | A última lista recebida registrou 197 exclusões de controle positivo, das quais 181 foram entregues por nome; a nova contagem depende da execução destas alterações. |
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

Na prova `foco-alheia-4` do commit `421f1a930`, as 316 entradas tiveram tentativa alheia, sem vazamento observado: consultas, 85 controles positivos em 97; consultas de fora e pelo corpo, 5 em 16; comandos, 81 em 203. Depois da correção do exemplar do plano, o Maestro informou que os quatro 503 desapareceram e a lista de exclusões caiu de 145 para **141**; as novas contagens separadas por matriz ainda não foram recebidas.

A lista recebida de 141 entradas está escrita em `acesso-cruzado.banco.test.ts`: **41 com prova A/B apontada e 100 com `prova: null`**. O teste confere o arquivo, o nome da entrada e o caso citado; as referências não representam aprovação de uma execução nova. Como os formatos sintéticos foram ajustados depois dessa lista, sua igualdade com as exclusões observadas ainda precisa ser conferida no GitHub: o teste deve apontar qualquer diferença, inclusive uma exclusão removida. As 100 linhas sem prova apontada permanecem abertas e podem conter caminho ainda sem demonstração de isolamento.

As operações privadas percorridas apenas por sondas negativas não integram o saldo com controle positivo; uma recusa por entrada inválida não demonstra isolamento. A guarda de janela da ponte protege a entrega da resposta, e os testes citados não provam isoladamente todos os efeitos anteriores à resposta; a operação privada de copiar para a área de transferência tem caminho próprio na casca.

A avaliação externa depende de decisão do responsável sobre autorização, orçamento e escopo. Se aprovada, é preciso contratar uma pessoa especialista independente e combinar as condições do ensaio. Nenhuma avaliação externa foi contratada ou medida nesta entrega.
