# Preparo do percurso MC30-01

A lista versionada em `percurso-dos-quadros.ts` registra os 77 nós da matriz, o endereço, o ticket, os passos e a situação. Ela também reúne as lacunas da matriz e as telas adicionais registradas pela operação; a aprovação de cada entrada começa vazia. O inventário de capturas já existente está em `capturas-inventario.md`.

O percurso `percurso-dos-77.spec.ts` cria uma conta e dados sintéticos, relê os registros e percorre os caminhos preparados. A função compartilhada `capturas.ts` só grava com `CAPTURAS=1`; o nó identifica a imagem no índice. O próprio roteiro anexa a relação nominal das pendências com seus motivos, mesmo sem produzir capturas. O teste de dados verifica a contagem, os nós únicos e os endereços registrados na casca.

Nesta versão há **72 caminhos escritos e 5 pendentes**. Escrito significa que há uma sequência preparada, ainda sem execução ou aprovação visual. Permanecem pendentes os cinco estados específicos abaixo, ausentes nos componentes atuais; as áreas de Estudos e Agenda existem. O teste de dados anterior ainda enumera os sete nós antigos e precisa ser atualizado fora do escopo permitido deste ticket.

O percurso isolado usa banco local, provedores e inteligência simulados; execute `pnpm --filter @app/web roteiro:percurso`. Sem `CAPTURAS=1`, não grava imagens. Nos dois quadros do seletor do Google Drive, a conexão é gravada, mas a permissão e as respostas de arquivo e metadados são simuladas no navegador; isso não comprova a integração real do seletor. As demais sequências também dependem da primeira execução no GitHub para comprovar que chegam aos estados descritos.

## Diferenças a conferir

| Referência | Produto lido no código | Decisão ou ação |
|---|---|---|
| 22-2575: detalhe de tarefa de estudo | O detalhe da origem Estudos não oferece “Ver projeto”. | Pendente até existir essa ação no detalhe. |
| 21-6950: janela de sessão | A sessão tem controles no plano e na tarefa, mas não a janela do quadro com “Concluir sessão”. | Pendente até existir esse estado. |
| 21-6725: reunião | O detalhe conectado não oferece “Ver transcrição”. | Pendente até existir essa ação. |
| 21-6738 e 21-6751: apresentação e aula | O detalhe conectado não oferece “Criar nota”. | Pendentes até existir essa ação. |
| 26-2564: resposta | A resposta do quadro é a pergunta pronta sobre o dia, que consulta o serviço sem IA; a pergunta livre usa a IA simulada. | O percurso exercita ambas e termina na resposta pronta. |
| 6-53, 6-229 e 12-32: detalhes de tarefas do ClickUp | O simulador disponível fornece uma tarefa de exemplo. | Os três percursos abrem o mesmo registro sintético; conferir as diferenças de estado. |
| 6-165 e 22-2528: seleção no ClickUp | O percurso abre as configurações atuais da conexão, depois da escolha do espaço. | Conferir a apresentação em relação aos quadros. |
| 21-5575, 21-5250, 21-6939 e 21-6621: Cofre | O percurso usa os estados do Cofre atual e um item sintético. | Conferir a correspondência visual. |
| 11-87: janela “Tarefas” com próximos prazos e ClickUp | O Painel apresenta o bloco “Tarefas de hoje” e a lista completa é uma tela; não localizei a janela equivalente. | O percurso registra o bloco atual e esta diferença; não é aprovação visual. |
| 6-98: janela “Avisos das contas” | O sino abre “Central de avisos”, que reúne avisos de tipos diferentes. | Conferir na aprovação; o roteiro registra a central. |
| 6-274: lista inicial de destinos | Capturar recebe texto e oferece “Escolher destino”. | Conferir na aprovação; o percurso abre a lista de destinos. |
| 21-6806: confirmação de prévia do extrato | O produto mostra a prévia e mantém “Confirmar importação” indisponível. | Mantido conforme a decisão da rodada; não tenta confirmar. |
| 21-6827: janela “Registro salvo” | Ao guardar uma captura, aparece o aviso “Captura salva.” com desfazer. | O percurso registra o aviso atual para comparação. |
| 11-74: “Voltar ao painel” | Ao criar pela lista, o retorno diz “Voltar às tarefas”. | Diferença já indicada na lista de telas sem quadro para conferência. |

A execução, a comparação em Claro e Grafite, a acessibilidade por teclado e leitor de tela e a correspondência com o Mac continuam para a fase final. Nenhum quadro ou tela sem desenho foi marcado como aprovado.
