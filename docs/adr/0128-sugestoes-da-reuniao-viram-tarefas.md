# 0128 · Sugestões de reunião que viram tarefa

## Contexto

Uma transcrição pode trazer compromissos ditos em voz alta. A IA pode apontá-los, mas o que uma fala manda fazer é só texto: nada vira tarefa sem uma escolha da pessoa, item por item, e cada sugestão mostra a fala de onde saiu. Sem autorização de IA, a pessoa precisa conseguir partir de uma fala e criar a tarefa à mão.

## Decisão

Reuniões passa a falar com Tarefas pelas portas. O clique usa o comando `criarTarefa` (ou `restaurarTarefa`, quando o cadastro anterior foi desfeito) junto do comando da sugestão, na mesma transação e com as mesmas capacidades. Para a regra pessoal que vier a cadastrar sozinha, sem sessão, Tarefas oferece `criarTarefaDeRegra` e `retirarTarefaDeRegra`, que gravam o diário e avisam quem acompanha tarefas; Reuniões as usa dentro de `criarPortasDePromessas`.

O que a IA sugeriu fica no registro de derivados do ADR 0106, com o tipo `sugestoes`, e sai junto com os demais quando a transcrição ganha revisão ou deixa de existir. A decisão da pessoa fica à parte, sem texto da transcrição: a fala, uma impressão do que ela dizia, a posição entre as sugestões da mesma fala, a situação e a revisão. O trecho e a reunião mostrados na tarefa são lidos na hora.

O identificador da tarefa é calculado da transcrição, da fala e da posição. Clique, regra e repetição de um pedido sem resposta chegam ao mesmo registro. A posição é contada por fala; uma impressão do título separa sugestões da mesma fala. A nova procura casa primeiro pela identidade da fala e impressão do título, preservando o aceite quando o texto da fala muda. Numa revisão nova: o que foi aceito continua aceito e avisa se o trecho mudou; o que foi recusado só vale para a revisão em que foi recusado. Excluir a tarefa não desfaz o aceite.

O prazo é calculado pelo servidor a partir do que a fala diz e do dia da reunião, não do dia do clique. A expressão que o modelo devolve só vale se estiver escrita na fala.

A procura segue o caminho do resumo: custo confirmado, trabalho na fila do Assistente (`tarefas_reuniao`), estado próprio e nova conferência antes de gravar.

## Consequências

O mapa de módulos ganha a relação de Reuniões com Tarefas. As duas tabelas novas entram na cópia e na exclusão da conta, na recuperação, no isolamento e no inventário. A criação à mão pela fala não depende de IA. Quantas tarefas o fornecedor real acha ou inventa não foi medido: só o simulador responde fora de produção.
