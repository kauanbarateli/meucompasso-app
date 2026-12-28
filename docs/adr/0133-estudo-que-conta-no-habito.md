# Estudo que conta no hábito

27/12/2026. MC15-04, em construção; a prova fica para o GitHub.

## Duas origens, um dia

A contribuição do estudo é guardada em `habit_contributions`, uma linha por sessão, à parte de `habit_marks`. O dia do hábito é a união das duas, contado uma vez por dia civil da conta (D20, D23). Desfazer a sessão apaga só a linha dela: o dia continua enquanto houver outra sessão ou a marca feita à mão. A rotina entrega `marcas` (à mão) e `estudo` separados, e é sobre `marcas` que marcar e desmarcar agem.

A alternativa de gravar o estudo em `habit_marks` com outra origem não serve: a chave é um dia por hábito, e desfazer uma sessão não saberia se o dia ainda se sustenta.

## Consentimento

A ligação é por curso, nasce desligada e só muda por um pedido da pessoa (`ligarEstudoAoHabito`). Vale para as sessões concluídas enquanto está ligada, registradas ou encerradas. Sessões anteriores não passam a contar, nem quando corrigidas. Desligar não apaga o que já contou, e desfazer uma sessão que contou continua retirando a marca dela.

Corrigir o dia de uma sessão move a marca no mesmo hábito. Se o dia novo não recebe marca (pausado, futuro ou anterior ao hábito), ela sai, pela mesma regra da marca feita à mão.

O dia é o da sessão, escolhido quando ela começa: quem atravessa a meia-noite conta no dia em que começou, e trocar o fuso da conta não move nada.

## Relação entre os módulos

Nenhum dos dois importa o outro, e o mapa de fronteiras não muda. Estudos declara a porta `HabitosDoEstudo`; Hábitos exporta as quatro funções que a atendem; a montagem liga. O hábito muda na mesma transação do comando da sessão, e o registro dele segue no diário pelo mesmo caminho, o que leva a mudança à cópia do Mac. A referência é o identificador da sessão: reenvio não soma.

## Módulo desligado

O que um módulo desligado não faz é criar contribuição. Com Estudos desligado, os comandos são recusados e o que existe fica. Com Hábitos desligado, a sessão é gravada normalmente, mas nenhuma contribuição se cria nem se move.

Desfazer uma sessão retira a contribuição dela sempre, também com Hábitos desligado: é o estudo limpando o que é dele, não uma gravação nova em Hábitos. Sem isso, o dia de uma sessão desfeita voltaria marcado ao religar. Corrigir o dia de uma sessão com Hábitos desligado deixa a marca onde estava, porque levá-la seria criar em outro dia.

## No Mac, sem internet

Iniciar, pausar, retomar, encerrar, registrar, corrigir e desfazer entram na fila de Estudos e saem na ordem em que foram feitos; o reenvio leva a mesma operação, que o serviço não aplica duas vezes. O hábito só muda quando o serviço recebe: até lá, o dia contado pelo estudo não aparece no Mac. Ligar e desligar pedem internet.

## Na tela

A escolha fica no curso, com o efeito dito antes do clique. Na rotina, o dia contado pelo estudo leva o capelo no lugar do check, e com as duas origens o capelo vai num selo ao lado dele; o texto para leitor de tela diz a origem. O botão do dia age só sobre a marca feita à mão.

