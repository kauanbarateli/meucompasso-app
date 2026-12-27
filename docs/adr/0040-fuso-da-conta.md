# O dia é o da conta

Situação: proposto.

"Hoje" e a data de cada marca seguem o fuso escolhido na conta. O relógio do aparelho e o do servidor não decidem dia nenhum. Aparelhos em lugares diferentes veem o mesmo dia.

## O que se guarda

O identificador da região, como `America/Sao_Paulo`, e nunca a diferença de horas, que muda com o horário de verão. Uma marca guarda o dia civil em que foi feita, então trocar de fuso não a move nem a repete: muda apenas qual dia é hoje dali em diante. Um prazo com hora continua na mesma hora do relógio.

Trocar às 23h30 para um fuso adiantado faz o dia que a tela chamava de hoje passar a ontem, com a marca nele. Trocar para um fuso atrasado faz o contrário: uma marca já feita no dia que deixa de ser hoje continua nele e aparece como dia que ainda não chegou.

## Quem muda

Só a pessoa, pelos comandos `trocarFuso` e `recusarFuso`, que só o aplicativo alcança. O envio leva o fuso que a tela tinha visto: se outro aparelho já trocou, é conflito, e a tela lê de novo. Um cliente autorizado não muda o dia da conta.

A sugestão pelo fuso do aparelho nunca troca sozinha. "Agora não" fica na linha da conta, e não no navegador, e vale em todos os aparelhos para aquele fuso.

## Fuso que o sistema deixou de reconhecer

As leituras usam `America/Sao_Paulo` enquanto durar, a conta continua abrindo, e a tela diz e oferece trocar. O valor gravado fica como está até a pessoa escolher.

## No Mac

Até a primeira carga da cópia local não há fuso da conta guardado no aparelho, e a cópia usa o do próprio Mac, porque não há outro dado. A partir da primeira leitura vale o da conta.

## O que fica fora

Eventos da Agenda mantêm o fuso de origem. O recálculo dos avisos é do MC28-01.
