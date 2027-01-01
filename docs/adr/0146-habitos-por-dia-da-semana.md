# Hábitos por dia da semana

30/12/2026. Escrito com o ticket MS-32. As provas ficam no registro da entrega.

A meta só dizia quantas vezes por semana. O responsável quer escolher em quais dias.

## Decisão

- **Duas formas de meta.** "Vezes por semana", de 1 a 7, como antes, ou "Dias da semana", com pelo menos um dia. Com dias, a quantidade é a deles.
- **Os dias ficam na linha da meta** (`habit_goals.week_days`), um bit por dia: segunda é 1, domingo é 64. Zero é "vezes por semana". A vigência é a da meta: mudar vale da semana corrente, inteira, em diante, e as passadas guardam a delas. Escolher no meio da semana um dia que já passou sem marca pode deixar essa semana por cumprir, como subir o número.
- **A sequência continua por semana.** A semana de um hábito com dias está cumprida quando todos os dias escolhidos estão marcados.
- **Marcar fora dos dias é permitido.** A marca conta como extra: não cumpre a meta, não quebra a sequência e não entra no postal.
- **Hoje** conta o hábito com dias só quando hoje é um deles, ou quando foi marcado.
- **Pausa** segue a regra de sempre: com dia parado e a meta por cumprir, a semana é pausada.

## Compatibilidade

- A migração só acrescenta a coluna, com padrão zero, e refaz a view da cópia. Todo hábito antigo continua "vezes por semana".
- O pedido sem `week_days` e com `weekly_target` é "vezes por semana". Assim o cliente que não conhece os dias segue criando e editando, e mudar o número nele tira os dias. Mudar só o nome ou o ícone os mantém.
- **Nenhuma regra do banco amarra o número aos dias.** A versão no ar grava a meta sem citar a coluna: se ela mudar o número numa linha com dias, o `CHECK` recusaria a gravação. Em vez disso, o domínio ignora os dias quando a quantidade deles não é o número.
- A cópia do Mac leva os dias em `weekdays_AAAA_MM_DD`, só quando há. O app antigo ignora o campo e mostra o hábito como "vezes por semana", com o mesmo número.
- A tela só manda `week_days` quando há dias, ao criar, ou quando mudaram, ao editar. O serviço anterior recusa o campo que não conhece.

## Na tela

- Na janela, a forma se escolhe em "Meta semanal", e os sete dias são caixas com o nome do dia. O escolhido fica preenchido.
- Na semana, o dia de fora tem o contorno tracejado, o nome dele diz "fora dos dias escolhidos" e uma legenda explica. A forma, e não só a cor, faz a diferença.
- No Painel, o hábito que não tem hoje entre os dias aparece como "Folga hoje".
- A exportação escreve os dias por extenso curto, como "seg, qua, sex".

## Ameaça, motivo e limite

- **Ameaça:** dias que não batem com o número fariam a semana nunca fechar, ou fechar antes. **Motivo:** o serviço recusa o pedido que não bate, o banco limita o campo de 0 a 127 e o domínio só usa os dias quando a quantidade confere. **Limite:** uma linha gravada fora do serviço com número diferente vale como "vezes por semana".

## O que se perde

- Voltar o serviço à versão anterior com dias já gravados mostra o hábito como "vezes por semana". Os dias voltam a valer com a versão nova, menos nas linhas em que o número mudou nesse meio-tempo.
- Há uma meta por semana: trocar duas vezes na mesma semana guarda só a última.
- Os dias não se editam sem internet, como o resto da edição de hábitos.
- O texto de privacidade em vigor fala em "Quantas vezes por semana". Os dias são a mesma meta dita de outro jeito; a próxima versão do texto pode dizer "e em que dias", se o responsável quiser.
