# Projetos

Projeto com as tarefas ligadas a ele, o quanto falta, com a conta à mostra, e os outros registros que têm a ver com ele. Usa Tarefas pela porta; Tarefas não o conhece.

## Portas

- `dominio`: a conta do progresso, as frases, a ordem das entregas e a cor.
- `contrato`: formatos dos comandos e das respostas.
- `interface`: `TelaProjetos`, `blocoDeProjetos`, `campoDoProjeto`, `colunaDoProjeto` e `verProjetoDaTarefa`, que a casca registra em Tarefas, e `ProjetosDoRegistro` e `JanelaDoRegistro`, para as telas dos outros registros.
- `servidor`: `criarProjetosNoServidor`, que recebe o registro dos módulos, e `reunirVinculaveis`.

## Regras

- A descrição opcional tem até 280 caracteres, aparece na cópia sem internet e na exportação, e não vai para diagnóstico.
- **Um projeto por tarefa,** guardado aqui, com a referência pelo titular. Ligar a mesma tarefa a dois ao mesmo tempo dá conflito. A tarefa concluída oferece abrir o projeto quando ele está acessível.
- **Uma conta só:** concluídas sobre não canceladas. Curso ligado registra as aulas como base; sem curso, contam as tarefas. Sem unidades é "Sem aulas" ou "Sem etapas", sem 0% e sem barra.
- **Excluir preserva as tarefas** e pode ser desfeito por 30 dias; volta só o que ninguém ligou a outro depois.
- **Arquivar** tira da lista, das entregas e do Painel. Projeto arquivado não recebe tarefa.
- **Vínculo é ligação:** tipo e identificador, sem cópia de título ou conteúdo (ADR 0099). Cada módulo declara os seus tipos em `vinculaveis`; Projetos não conhece nenhum, e o Cofre é recusado.
- **Desligar não toca o original.** O excluído ou sem acesso aparece sem nome.
- A tela reúne os três vínculos mais recentes de projetos ativos, lendo títulos e destinos nas origens; no Mac sem internet, usa apenas os tipos acessíveis na cópia.
- **Os outros vínculos não mudam o progresso.** Um curso ligado fornece a base por registro.
- **Só no aplicativo.** As leituras trazem títulos.
- O nome do projeto não vai para recibo, diário nem diagnóstico.

A decisão está no ADR 0060. No Mac, a leitura sem internet sai de `local.ts`, sobre a cópia e pela mesma montagem do serviço (`lib/montagem.ts`).
No Mac, a escrita sem internet entra na fila do motor com as regras do Quadro (ADR 0077): só sobre o que a tela mostrou, sem passar na frente do que já está guardado, e o conflito resolvido em "Envio deste Mac", por campo ou pela ação. O vínculo de uma tarefa que nunca foi ligada existe sem linha na cópia (`semRegistro`, no catálogo). Desfazer uma exclusão ou um desvínculo tira da fila o que ainda não saiu; o que já saiu, só o serviço restaura. Concluir e reabrir pela página saem sozinhos quando a rede volta.

Limite: "Nova tarefa" pela página, sem rede, fica para confirmar em Tarefas, pela regra de envio de Tarefas; o vínculo dela espera e sai depois.

Teste do Mac: `pnpm vitest run apps/mac/tests/projetos-no-mac.test.ts apps/mac/tests/projetos-escrita-no-mac.test.ts apps/mac/tests/paridade-projetos.banco.test.ts packages/sync`.

Teste: `pnpm vitest run modules/projetos apps/web/tests/projetos.banco.test.ts apps/web/tests/vinculos.banco.test.ts`.

## No app local, sem conta

`montarAreaDeProjetos(vinculaveis)`, em `local.ts`, grava no armazém do aparelho e responde às consultas e aos comandos com os nomes do serviço. Precisa da área de Tarefas ligada junto. Quem monta o app entrega os tipos que se ligam (`TipoNoApp`), na ordem em que aparecem; hoje, a nota, com o título tirado do índice.

Diferenças do serviço:

- A exclusão não tem prazo: `projetosExcluidos` lista todos, e só `esvaziarProjetosExcluidos` apaga de verdade, sem tocar em tarefas nem registros.
- Capa: só as gravuras prontas. Foto própria, ClickUp, delegação e envio ficam fora.

Teste: `pnpm vitest run modules/projetos/tests/local-no-mac.test.ts apps/mac/tests/projetos-no-app.test.ts apps/mac/tests/paridade-projetos-local.banco.test.ts`.

Os cartões permitem selecionar, arquivar e excluir em lote; a exclusão pede a quantidade e preserva as tarefas. Arquivar oferece desfazer por campo. No Mac sem internet, os comandos entram na fila de Projetos pela porta já existente, na ordem do lote. Itens guardados são informados como pendentes.
Ao criar ou renomear a pasta, é possível escolher uma das oito gravuras do aplicativo. Desmarcar a gravura revela de novo a foto ou a pasta padrão ([ADR 0150](../../docs/adr/0150-capas-prontas.md)).

A foto é privada e pertence ao projeto: uma pendência deve ser associada antes da conferência, e só a imagem pronta pode substituir a atual. O cancelamento, a substituição e a exclusão encaminham as chaves para a fila comum; reservas abandonadas são descartadas após 24 horas. Detalhes no [ADR 0061](../../docs/adr/0061-capa-privada-de-projeto.md).

"Escolher capa" só aparece quando o serviço diz que há armazenamento, pelo mesmo sinal da foto do perfil (`photo_available` de `capaDoPainel`, lido só do serviço). "Remover capa" continua disponível sem ele.

As pastas da lista e do Painel abrem no lugar, uma por vez, por clique, toque, Enter ou Espaço. Mostram até três tarefas abertas por ordem de entrega e a mesma capa 5:4 da página. O foco e o mouse revelam os títulos. Com a pasta aberta, cada folha leva à tarefa. Escape recolhe o leque e devolve o foco à pasta. A seta abre a página mesmo com a pasta fechada. A casca web fornece a transferência privada, e o recorte é compartilhado com as imagens da conta; no app de Mac a escolha, o recorte, o envio e a troca são nativos (ADR 0097), e a página vê só a miniatura. Sem transparência, o fundo é sólido.

A tarefa do ClickUp pode ser ligada pelo detalhe quando há internet, também no Mac. Enquanto estiver atribuída à pessoa, participa do progresso; após a delegação completa, fica no histórico paginado. O histórico só revela destinatários e link depois de conferir acesso à origem, e não guarda título antigo. Vínculos externos e histórico são exportados e apagados com o projeto ou a conta; não entram na cópia offline. Uma proposta incerta conserva apenas referências técnicas após a exclusão definitiva do projeto. Consulte o [ADR 0122](../../docs/adr/0122-delegacao-clickup-projeto.md).

No histórico, “Trazer de volta” abre a confirmação do ClickUp quando a conexão ainda alcança a tarefa e permite alterações.

As janelas de nome e de nova tarefa perguntam antes de descartar alterações; se a tarefa já foi criada, a retomada apenas repete o vínculo pendente.
