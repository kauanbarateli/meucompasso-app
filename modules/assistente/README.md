# `@app/assistente`

Controla a autorização de inteligência artificial por módulo e por conta conectada e reserva o gasto antes de cada chamada.

| Porta | Promete |
|---|---|
| `dominio.ts` | Catálogo de fontes, seleção de autorizações exatas e teto em centavos. |
| `contrato.ts` | Consulta dos Ajustes e comandos de autorização e revogação. |
| `interface.tsx` | Seção Inteligência artificial em Ajustes e as ações propostas, na web e no Mac. |
| `servidor.ts` | Registro, porta única de chamada, uso, exportação e exclusão. |

Tudo começa desligado. O Cofre fica fora do catálogo. Retirar a autorização durante a chamada descarta o resultado. O registro de uso guarda data, fonte, quantidade e custo. O teto é por titular e por mês UTC. Custo positivo abaixo de um centavo ocupa um centavo. Sem informação confiável sobre o valor cobrado, o máximo reservado continua contado.

O simulador sintético está em `@app/conectores/simulador-ia`. Rode `pnpm vitest run modules/assistente/tests/dominio.test.ts apps/web/tests/assistente.banco.test.ts --maxWorkers=2` pela fila da máquina. Veja as ameaças e os limites em [ADR 0056](../../docs/adr/0056-autorizacao-por-fonte-da-ia.md).

A cópia inclui as permissões e o uso de inteligência artificial. **Ameaça:** uma leitura sem filtro pode expor escolhas de outra conta. **Motivo:** as projeções filtram o titular e usam a política por linha. **Limite:** o retrato legado materializa as linhas deste módulo e pode ter instante diferente dos demais.

A previsão local consulta apenas fontes já autorizadas e não despacha ao fornecedor. Uma fonte pode fornecer partes do mesmo pedido; a reserva e a confirmação de permissão continuam valendo para o conjunto inteiro.
A fonte de perguntas de Tarefas compartilha o cálculo do bloco de hoje. A resposta pronta usa a capacidade da sessão e as permissões nativas das origens, sem chamar um fornecedor; a pergunta livre confere a autorização de cada fonte antes de ler e enviar. Conversas ficam por até 90 dias e podem ser apagadas, junto das propostas pendentes; a marca da exclusão é copiada para o registro externo. Decisão: [ADR 0114](../../docs/adr/0114-perguntas-com-fontes.md).

As ações que o assistente e os agentes propõem só acontecem com o clique da pessoa, uma por vez. Quem monta o app entrega os módulos a `criarPropostas`, e cada um declara em `acoes` o que aceita que se proponha. Decisão: [ADR 0127](../../docs/adr/0127-acoes-propostas-e-confirmadas.md).

A pergunta livre ordena os achados por termos e informa separadamente as fontes consultadas em parte. Em reuniões, usa a fala indicada pelo índice e as vizinhas; propostas sem referência continuam sujeitas à validação e à confirmação da pessoa. A resposta pronta de hoje conta também as atrasadas, mas a hora anunciada vem de uma tarefa de hoje. Quando uma tarefa sai da lista, a conversa preserva o texto e remove só a ligação que deixou de estar disponível.

Se a busca não achar registros, uma fonte autorizada e ligada permite enviar a pergunta sem conteúdo de registros. A resposta informa a ausência de achados e as propostas continuam exigindo confirmação.
