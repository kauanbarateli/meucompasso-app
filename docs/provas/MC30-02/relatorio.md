# MC30-02 — relatório para decisão

Base da matriz: `junta/leva-484`, com ClickUp simulado ligado. Os resultados foram informados pelo Maestro: a matriz passou duas vezes, com 57 de 57 testes em cada execução (114 no total); os demais arquivos entre contas, isolamento e ponte tiveram 195 de 195 na leva-483.

| Critério | Prova | Situação |
|---|---|---|
| Inventário e acesso entre contas | `inventario-mc30-02.test.ts` e `acesso-cruzado.banco.test.ts`: tabelas com amostra, consultas e comandos declarados. A tentativa alheia é comparada com ausente mesmo sem controle positivo; para contar uma consulta própria com identificador como positiva, o resultado deve diferir do ausente. | São 331 entradas e 331 tentativas alheias, sem vazamento observado; 191 têm controle positivo. As 140 entradas restantes têm casos A/B apontados; a ausência de prova derruba o teste. |
| Rotas | `classificacao-rotas-mc30.test.ts` detecta rota não classificada; `evidencias-rotas-mc30.test.ts` liga famílias a arquivos e casos. Há pedidos reais nas famílias identidade, arquivos, comandos e consultas, conexões, Timbro e agentes. | Os casos citados têm os limites descritos na própria tabela; classificação não é execução nem prova de todos os parâmetros. |
| Ponte do Mac | `apps/mac/tests/inventario-ponte-mc30.test.ts` associa todo tipo e ação do contrato a caminho Swift e caso existente; caminhos incluem serviço autenticado, lote, conta, entrada, cópia, Drive, imagens, alertas, resumo, saída e janela. | Os casos representativos exercitam a guarda indicada; não demonstram cada efeito de cada ação nem toda troca em voo. |
| Falhas e retomada | `acesso-cruzado.banco.test.ts`, caso “uma consulta interrompida após a leitura não entrega dados parciais e pode ser repetida”; provas de comando, arquivos, trabalhos e exclusão nos testes correspondentes. | Há provas específicas de interrupção; efeitos de serviços externos são simulados. |
| Diagnósticos | `acesso-cruzado.banco.test.ts`, “os diagnósticos da montagem não recebem título, nome, endereço ou valor enviados”. | Marcadores sintéticos cobrem a montagem exercitada, não todos os possíveis campos de todos os provedores. |
| Exportação, exclusão e restauração | `exportacao-aceite.banco.test.ts`, `eliminacao-da-conta.banco.test.ts` e `infra/recuperacao/tests/banco.banco.test.ts`. | A restauração com todos os módulos passou na leva 402, segundo o resultado do Trilho. |
| Cofre | `apps/web/tests/acesso-cruzado-cofre-privado.banco.test.ts`, `apps/web/roteiro/cofre-busca-assistente.spec.ts`, `apps/web/tests/exportadores.test.ts:73`, `apps/web/tests/agentes.banco.test.ts:251` e `apps/web/tests/busca-registro.test.ts:26`. | Casos de banco e tela informados como verdes; a tela cobre busca e assistente com Cofre aberto. Os demais casos conferem que o Cofre não entra na exportação, nas ferramentas do agente ou na busca. |
| Revogação | Casos e limites relacionados abaixo. | São provas de caminhos específicos, não de toda operação de cada fornecedor. |
| Fornecedores e prazos | `apps/web/tests/fornecedores.test.ts`, `textos.test.ts`, `packages/servidor/inventario.ts` e testes de limpeza. | Confrontam conectores, política e prazos do código; retenção praticada por terceiros não foi medida. |
| Carga com 25 pessoas | `carga-completa-3`, commit `bf4ef5173`; `docs/provas/MC29-03/carga.md`. | Na máquina do GitHub: 29 minutos, 20.456 pedidos, 3.493 gravações, zero falha; maior p95 das telas 190 ms no ar e 172 ms com Google e ClickUp simulados mudos, para meta de 2 s. Os 25 painéis juntos tiveram p95 de 651 ms na fase com fornecedores mudos. A consulta ao vivo do ClickUp desistiu em 8,0 s, como previsto; a passagem do agendador passou de 2,9 s a 50,6 s com os fornecedores mudos, fora da meta. No fornecedor real, não medido. |

## Revogações e prazos

| Revogação | Prova e limite do prazo |
|---|---|
| Sessão | `apps/web/tests/sessao.banco.test.ts`, “sair revoga o cookie anterior no próximo pedido e preserva a outra sessão”; 30 dias sem uso em `packages/servidor/identidade.ts:315`, limpeza de vencidos em `packages/servidor/inventario.ts`. |
| Aparelho | `packages/servidor/tests/aparelhos.banco.test.ts`, “o Mac renova depois de a pessoa sair do navegador, e encerrar o aparelho o recusa na hora”; 30 dias sem uso em `packages/servidor/identidade.ts:369`. |
| Timbro | `apps/web/tests/pareamento-timbro.banco.test.ts`, “isola a autorização por conta e revoga o aparelho mesmo no meio do envio”; usa acesso do aparelho. |
| Agente e assistente | `apps/web/tests/agentes.banco.test.ts`, “a proposta espera a pessoa, e revogar a cancela e corta o acesso”; `apps/web/tests/assistente.banco.test.ts`, “revogar e autorizar de novo enquanto o provedor responde descarta a resposta anterior”, “revogar depois de começar a montar os trechos impede o envio” e “uma revogação antes da confirmação adiada descarta o resultado”. |
| Google | `apps/web/tests/conexoes/eventos-google.banco.test.ts`, “uma conta revogada para de consultar enquanto a outra continua”; `apps/web/tests/conexoes/fotos-google.banco.test.ts`, “descarta resposta em voo ao desligar e remove o acesso ao desconectar”; remoção dos nomes sem autorização em `modules/conexoes/lib/inventario.ts`. |
| ClickUp | `apps/web/tests/clickup-busca.banco.test.ts`, “acesso retirado da conta pede para reconectar, sem dizer que a tarefa sumiu”; permissões em `modules/conexoes/lib/inventario.ts` dependem da remoção ou mudança informada pelo serviço. |

## Fora do saldo das matrizes e riscos

Na prova `foco-matriz-484`, com ClickUp simulado, **331 de 331 entradas** tiveram tentativa alheia, sem vazamento observado. Os controles positivos foram **83 de 100 consultas**, **5 de 20 consultas de fora ou pelo corpo** e **103 de 211 comandos**. Havia 36 criações com referência e 27 sem; as criações com referência são comparadas com identificador inexistente. Em `criarRascunhoGmail`, a exceção nominal permite guardar em B o que B digitou: o teste de envio recusa conexão e anexo de A como inexistentes, sem operação externa. Só o contador `change_number` de B é normalizado no recibo de criação aplicada.

Na leva-481, a lista de exclusões correspondeu exatamente ao observado: entraram 17 e saíram duas. Seus casos apontados incluem provas próprias acrescentadas para consultas e as provas reais de ClickUp em `acesso-cruzado-clickup.banco.test.ts` e `clickup-alteracao.banco.test.ts`; a lista e suas referências passaram na leva-481. Os números mais antigos de 125 exclusões incluíam três casos em que a recusa vinha de dublês; os testes posteriores de ClickUp, cópia do Google pela porta real e Cofre foram informados verdes, sem que isso prove automaticamente todas as demais entradas.

Os grupos rotina, guarda, Google e trabalho passaram, respectivamente, com 20/20, 11/11, 12/12 e 11/11, segundo o resultado recebido. A matriz de busca, vínculos e perguntas apontou 15 leituras sem controle na massa comum; as 15 e a ação de pagamento têm casos no arquivo `acesso-cruzado-leituras.banco.test.ts`, informados como 16/16. Duas listagens são vazias por desenho. Os trabalhos de finanças, avisos, reuniões, operações e conexões têm 26 casos A/B em `acesso-cruzado-trabalhos.banco.test.ts`; os dez casos restantes cobrem cinco tipos de busca e cinco do ClickUp. Na leva-484, nenhuma entrada do inventário então montado ficou sem prova, e a falta de caso derruba o teste. A revisão posterior identificou trabalhos de Assistente, Arquivos e Exportação ausentes daquela montagem. As provas específicas passaram com 42/42 no Assistente e 9/9 em Arquivos e Exportação; a execução conjunta com a trava da montagem completa ainda será feita.

## Ressalvas

- O inventário de trabalhos reúne os tipos declarados em `acompanha` e os tipos da lista escrita. Um trabalho novo em módulo já listado só aparece se estiver em um desses lugares.
- As 331 tentativas incluem 27 criações sem referência a outra conta na matriz genérica. Três delas — `criarPasta`, `registrarEnvioDoDrive` e `aceitarCurso` — têm tentativas com referência alheia em `acesso-cruzado-trabalhos-copias.banco.test.ts`; as outras 24 não testam referência alheia naquela matriz.
- Em consulta sem identificador, o controle positivo exige resposta não vazia; uma resposta vazia não comprova acesso ao dado próprio.
- Nas ferramentas de agente, a matriz procura vazamento, sem comparar a resposta com a de um identificador inexistente.
- Os fornecedores foram simulados; tempo e isolamento nos fornecedores reais não foram medidos.
- A ponte do Mac foi provada por caminhos de código, não por cada ação. Os testes citados não demonstram isoladamente todos os efeitos anteriores à resposta.
- Não foi feito teste de invasão externo. Sua contratação e seu escopo dependem do responsável.
