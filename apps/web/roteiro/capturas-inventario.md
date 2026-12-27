# Capturas para aprovação

Os roteiros são preparados para execução com `CAPTURAS=1`. A função `capturas.ts` grava PNGs em `test-results/capturas/<ticket>/` e acrescenta os metadados a `test-results/capturas/indice.json`. A aprovação ainda depende da execução dos roteiros e da conferência das imagens. A cobertura abaixo descreve o que existe no ramo; não afirma que os estados foram aprovados.

| Tela sem quadro | Roteiro disponível | Situação |
|---|---|---|
| Entrada e recuperação MC03-02 | `senha.spec.ts` | Entrada, recuperação, foco em revelar senha e confirmação de troca preparados. |
| Aparência MC04-04 | `aparencia-capturas.spec.ts` | Preparado para Claro e Grafite, 1440 e 320. |
| Tarefas MC06-01 | `tarefas-capturas.spec.ts`, `tarefas-estados.spec.ts`, `tarefas-quadro.spec.ts` | Estados de lista, situações, restauração e permissão preparados. |
| Quadro MC06-02 | `tarefas-quadro.spec.ts` | Quadro preenchido, carregando e erro preparados. |
| Contas e conexões FN-07 | `roteiro-conexoes/ajustes.spec.ts` | Seletor, espera, erro, permissão e desconexão adaptados. |
| Conectar Google MC09-01 | `google-ajustes.spec.ts`, `roteiro-conexoes/google.spec.ts` | Seleção, falha, recusa e retorno adaptados. |
| Alterar no ClickUp MC13-01 | `roteiro-conexoes/clickup.spec.ts` | Conferindo, escolha, sem permissão, espera, falha e conflito preparados. |
| Busca no ClickUp MC12-02 | `clickup-busca-capturas.spec.ts` | Busca, espera, vazio, parcial, detalhe, sem espaço, reconexão, falha e sem internet preparados. |
| Prévia do extrato MC20-01 | `financas-extrato.spec.ts` | Escolha, mapa, prévia com erros, vazio, valores ocultos, acesso e conexão; confirmação permanece indisponível. |
| Agenda MC11-01 | `agenda.spec.ts`, `agenda-estados-capturas.spec.ts` | Semana, sucesso, repetição, estreita, carregamento, erro e sem permissão preparados. |
| Hábitos MC14-01 | `habitos-estreia.spec.ts`, `habitos-capturas.spec.ts`, `habitos.spec.ts`, `habitos-medidas.spec.ts` | Estreia na rotina, meta e Painel, semana sem meta e edição, em 1440, 768 e 320. |
| Contas que se repetem MC18-03 | `contas-repetidas-capturas.spec.ts` | Vazio, criação, previsão, recebido, alcance da edição, pausa, espera, erro, sem permissão e sem internet preparados com respostas sintéticas. |
| Cartão MC19-03 | `cartao-capturas.spec.ts` | Cadastro, faixa, parcelas, faturas, pagamento, estorno, juros, ajuste, exclusão, desfazer, espera, erro e sem permissão preparados. |
| Drive MC21-01 | `drive-capturas.spec.ts`, `drive.spec.ts` | Caminho, vazio, carregamento, erro, permissão, ações, pastas, envios, mover, desfazer e lixeira em 1440, 768, 420 e 320. |
| Transcrição TB02-02 | `drive-capturas.spec.ts` | Roteiro existente adaptado. |
| Baixar dados LG-01 | `exportacao.spec.ts` | Estados existentes adaptados. |
| Notas com duas versões e rascunho MC07-03 | `duas-versoes.spec.ts`, `rascunho-da-nota.spec.ts` | Comparação, rascunho protegido e aviso de nota grande preparados. |
| Avisos por e-mail MC28-03 | `aviso-email.spec.ts` | Preferência, confirmação e cancelamento preparados. |
| Perfis do Painel MC04-01 | `perfis-capturas.spec.ts` | Roteiro existente adaptado. |
| Fuso MC14-02 | `fuso-da-conta-capturas.spec.ts` | Roteiro existente adaptado. |
| Seu dia MC04-05 | `seu-dia-capturas.spec.ts` | Roteiro existente adaptado. |
| Áreas em Ajustes MC04-03 | `areas-capturas.spec.ts` | Lista, confirmação, área desativada, carregamento, erro, sem internet e sem permissão preparados. |
| Captura com conta a pagar MC08 | `captura-capturas.spec.ts` | Campos, erros e conversão sem desfazer preparados. |
| Captura MC07-01 | `captura-capturas.spec.ts` | Roteiro existente adaptado. |
| Biblioteca MC16-01 | `biblioteca.spec.ts` | Roteiro existente adaptado. |
| Permissões de IA MC24-01 | `ajustes-ia.spec.ts` | Roteiro existente adaptado. |

A aprovação exige executar os roteiros e conferir os PNGs; teste funcional não substitui captura visual.

Somente Mac (listadas, sem PNG preparado nesta rodada):

| Tela | Roteiro ou ensaio existente |
|---|---|
| MC02-03: sem internet e sem espaço | `apps/mac/roteiro/copia.spec.ts`, `apps/mac/roteiro/casca.spec.ts`, `apps/mac/tests/ensaio.test.ts` |
| MC02-04: estados da cópia e correção | `apps/mac/roteiro/mc06-03-local.spec.ts`, `apps/mac/roteiro/copia.spec.ts` |
| MC02-07: vidro na barra do título | `apps/mac/App/Tests/CascaTests/AparenciaDaJanelaTests.swift`; a aparência de janela também aparece em `apps/mac/tests/ensaio.test.ts` |
| MC28-02: alertas e permissão nativa | `apps/mac/App/Tests/CascaTests/AlertasNaCascaTests.swift`; não identifiquei roteiro de captura da janela do sistema |
| UX-03: barra de menus e captura nativa | `apps/mac/tests/ensaio.test.ts`; não identifiquei roteiro de captura específico de todos os estados |

A existência dos ensaios não garante imagens aprováveis de cada estado.
