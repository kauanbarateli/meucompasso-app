# Preparo do percurso MC30-01

A lista versionada em `percurso-dos-quadros.ts` registra os 77 nós da matriz, o endereço, o ticket, os passos e a situação. Ela também reúne as lacunas da matriz e as telas adicionais registradas pela operação; a aprovação de cada entrada começa vazia. O inventário de capturas já existente está em `capturas-inventario.md`.

O percurso `percurso-dos-77.spec.ts` cria uma conta e dados sintéticos, relê os registros e percorre os caminhos preparados. A função compartilhada `capturas.ts` só grava com `CAPTURAS=1`; o nó identifica a imagem no índice. O teste de dados verifica a contagem, os nós únicos e os endereços registrados na casca.

Nesta versão há **77 caminhos escritos e 0 pendentes**. Escrito significa que há uma sequência preparada, ainda sem execução ou aprovação visual.

O percurso isolado usa banco local, provedores e inteligência simulados; execute `pnpm --filter @app/web roteiro:percurso`. Sem `CAPTURAS=1`, não grava imagens. Nos dois quadros do seletor do Google Drive, a conexão é gravada, mas a permissão e as respostas de arquivo e metadados são simuladas no navegador; isso não comprova a integração real do seletor. As sequências de tarefa de estudo e de eventos conectados usam respostas sintéticas locais, como os roteiros dessas áreas; projeto, transcrição e notas são registros criados no serviço. As sequências dependem da primeira execução no GitHub para comprovar que chegam aos estados descritos.

O percurso usa dados sintéticos e, onde o exemplo do quadro é reproduzível, mantém seus títulos, horários e locais. Painel e Tarefas recebem cinco títulos de exemplo; Projetos usa Aurora, Estúdio Norte e Pós em Design; Finanças recebe Energia elétrica (R$ 148,00) e Internet (R$ 119,90); Estudos usa Tipografia e Biblioteca usa Design para todos (página 84 de 240). As datas acompanham o dia da execução. As origens, vínculos, quantidades e demais valores ainda podem diferir; a correspondência completa não foi medida. Uma falha em preparação, quadro ou fotografia é anexada ao resultado; o teste continua nos demais e falha ao final se houver registros.

Antes das fotos, o percurso aguarda pedidos e indicadores por até 15 segundos; esperas excedidas e mensagens do console, erros de página e detalhes disponíveis do painel do Next são anexados a `diagnosticos-das-capturas.txt`. A existência e a natureza dos erros dependem da próxima execução. Painel, Projetos, Finanças, Estudos e Ajustes recebem também a imagem da página inteira em claro e 1440 px.

## Diferenças a conferir

| Referência | Produto lido no código | Decisão ou ação |
|---|---|---|
| 22-2575: tarefa de estudo | O título corresponde ao quadro; o projeto vinculado é Aurora, em vez de Pós em Design. | Conferir a identificação do projeto. |
| 21-6950: sessão | O plano usa Tipografia e Pós em Design; a data e os detalhes da sessão podem diferir do quadro. | Conferir a janela de sessão. |
| 21-6725, 21-6738 e 21-6751: eventos | Títulos, horários, durações e locais seguem os quadros; conta e transcrição são sintéticas e as datas acompanham a semana do ensaio. | Conferir a vinculação e os detalhes reais depois da prova. |
| 26-2564: resposta | A resposta do quadro é a pergunta pronta sobre o dia, que consulta o serviço sem IA; a pergunta livre usa a IA simulada. | O percurso registra a resposta pronta e depois exercita a pergunta livre. |
| 6-53, 6-229 e 12-32: detalhes de tarefas do ClickUp | O simulador disponível fornece uma tarefa de exemplo. | Os três percursos abrem o mesmo registro sintético; conferir as diferenças de estado. |
| 6-165: importar ClickUp | O quadro oferece seleção de tarefas e “Trazer para hoje”; a conexão atual seleciona espaços e listas. | Mudou por decisão do plano (MC12-01); o percurso confere a escolha de espaço e lista. |
| 22-2528: seleção no ClickUp | O percurso abre as configurações atuais da conexão, depois da escolha do espaço. | Conferir a apresentação em relação ao quadro. |
| 21-3392: Estudos | O quadro mostra “Meta semanal” e “Aulas e revisões”; a tela atual não apresenta esses blocos. | Conferir a lacuna na tela. |
| 22-2589: tarefa concluída | O quadro oferece “Ver projeto”; o detalhe atual oferece escolha de projeto, mas não o botão. | Conferir a lacuna na tela. |
| 21-5575, 21-5250, 21-6939 e 21-6621: Cofre | O percurso usa os estados do Cofre atual e um item sintético. | Conferir a correspondência visual. |
| 11-87: janela “Tarefas” com próximos prazos e ClickUp | O Painel apresenta o bloco “Tarefas de hoje” e a lista completa é uma tela; não localizei a janela equivalente. | O percurso registra o bloco atual e esta diferença; não é aprovação visual. |
| 6-98: janela “Avisos das contas” | O sino abre “Central de avisos”, que reúne avisos de tipos diferentes. | Conferir na aprovação; o roteiro registra a central. |
| 6-274: lista inicial de destinos | Capturar recebe texto e oferece “Escolher destino”. | Conferir na aprovação; o percurso abre a lista de destinos. |
| 21-6806: confirmação de prévia do extrato | O produto mostra a prévia e mantém “Confirmar importação” indisponível. | Mantido conforme a decisão da rodada; não tenta confirmar. |
| 21-6827: janela “Registro salvo” | Ao guardar uma captura, aparece o aviso “Captura salva.” com desfazer. | O percurso registra o aviso atual para comparação. |
| 11-74: “Voltar ao painel” | Ao criar pela lista, o retorno diz “Voltar às tarefas”. | Diferença já indicada na lista de telas sem quadro para conferência. |

A execução, a comparação em Claro e Grafite, a acessibilidade por teclado e leitor de tela e a correspondência com o Mac continuam para a fase final. Nenhum quadro ou tela sem desenho foi marcado como aprovado.
