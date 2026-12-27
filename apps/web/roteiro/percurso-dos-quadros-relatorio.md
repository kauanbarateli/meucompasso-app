# Preparo do percurso MC30-01

A lista versionada em `percurso-dos-quadros.ts` registra os 77 nós da matriz, o endereço, o ticket, os passos e a situação. Ela também reúne as lacunas da matriz e as telas adicionais registradas pela operação; a aprovação de cada entrada começa vazia. O inventário de capturas já existente está em `capturas-inventario.md`.

O percurso `percurso-dos-77.spec.ts` cria uma conta e dados sintéticos, relê os registros e percorre os caminhos preparados. A função compartilhada `capturas.ts` só grava com `CAPTURAS=1`; o nó identifica a imagem no índice. O próprio roteiro anexa a relação nominal das pendências com seus motivos, mesmo sem produzir capturas. O teste de dados verifica a contagem, os nós únicos e os endereços registrados na casca.

Nesta versão há **50 caminhos preparados e 27 pendentes**. Preparado significa que há uma sequência escrita, ainda sem execução ou aprovação visual. Entre os pendentes estão sessões de estudo (MC15-03), busca em arquivos e reuniões (MC23-02), estados de evento externo (MC11-04), sugestões de reunião (MC24-03) e assistente e ações propostas (MC25-01/02). Outros estados já têm partes no produto ou roteiros próprios, mas ainda precisam de preparação no percurso único; a lista indica o ticket e, quando conhecido, o roteiro existente. Eles não são contados como completos.

## Diferenças a conferir

| Referência | Produto lido no código | Decisão ou ação |
|---|---|---|
| 11-87: janela “Tarefas” com próximos prazos e ClickUp | O Painel apresenta o bloco “Tarefas de hoje” e a lista completa é uma tela; não localizei a janela equivalente. | O percurso registra o bloco atual e esta diferença; não é aprovação visual. |
| 6-98: janela “Avisos das contas” | O sino abre “Central de avisos”, que reúne avisos de tipos diferentes. | Conferir na aprovação; o roteiro registra a central. |
| 6-274: lista inicial de destinos | Capturar recebe texto e oferece “Escolher destino”. | Conferir na aprovação; o percurso abre a lista de destinos. |
| 21-6806: confirmação de prévia do extrato | O produto mostra a prévia e mantém “Confirmar importação” indisponível. | Mantido conforme a decisão da rodada; não tenta confirmar. |
| 21-6827: janela “Registro salvo” | Ao guardar uma captura, aparece o aviso “Captura salva.” com desfazer. | O percurso registra o aviso atual para comparação. |
| 11-74: “Voltar ao painel” | Ao criar pela lista, o retorno diz “Voltar às tarefas”. | Diferença já indicada na lista de telas sem quadro para conferência. |

A execução, a comparação em Claro e Grafite, a acessibilidade por teclado e leitor de tela e a correspondência com o Mac continuam para a fase final. Nenhum quadro ou tela sem desenho foi marcado como aprovado.
