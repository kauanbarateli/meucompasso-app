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

Com Estudos desligado, os comandos são recusados. Com Hábitos desligado, a sessão é gravada normalmente e o hábito fica como está: nada se grava nem se apaga. Uma consequência: a sessão desfeita nesse intervalo continua marcada quando Hábitos volta.
