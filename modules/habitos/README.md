# `@app/habitos`

Promete guardar os hábitos de um titular, com meta semanal, a marca de cada dia e os períodos parados, mostrar a semana, o mês, a meta, a sequência e os postais, e guardar a aparência do personagem.

| Porta | Promete |
|---|---|
| `dominio.ts` | a semana, a situação de cada dia, a sequência, o postal, as opções do personagem e a rotina que as telas mostram |
| `contrato.ts` | campos aceitos por comando e consulta, a aparência do personagem, os limites e as origens da marca |
| `interface.tsx` | `TelaHabitos`, `HabitosDoPainel`, `blocoDeHabitos`, o registro do bloco, e `ProvedorDeHabitosNoMac`, por onde o app do Mac entrega a fila |
| `local.ts` | as consultas de hábitos e o personagem sobre a cópia do Mac, os catálogos das marcas e do personagem e as marcas na fila |
| `servidor.ts` | `criarHabito`, `editarHabito`, `pausarHabito`, `retomarHabito`, `arquivarHabito`, `desarquivarHabito`, `marcarDia`, `desmarcarDia`, `mudarPersonagemDeHabitos`; `rotinaDeHabitos`, `listaDeHabitos`, `detalheDoHabito`, `personagemDeHabitos`; exportar e excluir os dados |

Capacidades: `habitos.ler` e `habitos.escrever`.

## Invariantes

- Toda leitura e gravação filtra pelo titular, e o banco repete o filtro por política.
- Uma marca por hábito e dia é a chave da tabela. Marcar o que já está marcado, de outra aba ou de outro aparelho, é aplicado e não faz nada.
- Cada dia é um campo do hábito (`day_2026_03_16`), e o comando diz o que a tela via. Dia pausado, futuro ou anterior ao hábito não casa com o que se viu e volta como conflito. Um comando leva um dia só.
- Só um pedido montado à mão, sem dizer o que via, chega à gravação com um dia fora do alcance: ele falha sem gravar.
- Hábito não se exclui: arquiva-se. Excluir a conta apaga tudo.
- A marca feita à mão é `manual` e só ela vive em `habit_marks`. O que o estudo conta fica em `habit_contributions`, à parte, e o dia do hábito é a união das duas, uma vez ([ADR 0133](../../docs/adr/0133-estudo-que-conta-no-habito.md)).
- Quem contribui chega pela porta de `servidor.ts` (`registrarContribuicao`, `retirarContribuicao`), ligada pela montagem. Hábitos não conhece o módulo que contribui. Com Hábitos desligado, a porta não cria nem move; retirar continua valendo.

## Na tela

- O dia é o do fuso da conta, lido a cada pergunta. A marca guarda o dia civil em que foi feita, e trocar de fuso não a move. Para o leste, o hoje de antes vira ontem. Para o oeste, a marca de um dia que ainda não chegou fica na data dela e já vale quando ele chegar. Nos dois casos ela conta uma vez.
- A consulta `rotinaDeHabitos` devolve as linhas guardadas, e a tela monta a semana, o mês, a meta e a sequência por `montarRotina`. O Painel e a tela Hábitos leem o mesmo dado, mostram a marca antes da resposta e viram o dia sozinhos.
- Marcar sem resposta não apaga o que se pediu depois: vale o último pedido. O envio sem resposta só sai de novo se ainda for o pedido; se não, o app lê o serviço e manda apenas o último, sem reenviar a marca desfeita. O aviso de um dia só sai com a confirmação do pedido daquele dia. Sem conexão, o pedido fica na tela e sai quando ela volta, enquanto a tela estiver aberta. Há pendência quando o querido difere do confirmado: até o serviço confirmar o mesmo, com envio no ar ou não, sair ou recarregar avisa. A pendência vive fora da tela, na memória da conta (`useMemoriaDaConta`): trocar de tela não a perde, o aviso ao sair vale em qualquer uma, e ela nunca vai para o armazenamento do navegador. Toda pendência tem na tela um jeito de resolver: se o dia dela não tem botão, como no hábito arquivado, uma linha diz qual é e deixa tentar de novo, quando o serviço aceitaria, ou descartar, com confirmação.
- Limite conhecido ([ADR 0031](../../docs/adr/0031-marca-de-habito-vale-o-ultimo-pedido.md)): um envio antigo que chegue depois da releitura ainda é aceito se o dia voltou ao valor que ele viu. A pessoa vê a marca e a desfaz com um clique.
  Saída estudada e não adotada: gastar o identificador antigo com outro conteúdo, para o atrasado cair em `conflito_de_recibo`.
- "Novo hábito" e "Editar hábito" perguntam antes de descartar o que mudou; editar também pergunta ao pausar e arquivar.
- No Painel só o dia de hoje muda. Os quatro primeiros cartões ilustram a meta em quatro estágios. Um toque alterna a marca manual. Com origem exclusiva nos Estudos, apenas informa a origem. Os dias passados se marcam na tela Hábitos.
- A marca se vê pela forma: marcado tem o check; hoje, o anel e o mais; passado sem marca, o menos; pausado, a pausa; o que não chegou fica vazio; o dia fora dos escolhidos tem o contorno tracejado.
- O mês é uma grade: cada dia diz a data e quantos registros, e se percorre pelas setas. A cor nunca é o único sinal: o dia com marca traz o número.
- Novo hábito sugere um dos seis ícones pelo nome até a primeira escolha manual. Na edição, o ícone só muda por escolha explícita.
- A rotina se ajusta pela largura do bloco, e não pela da janela. Abaixo de 700, cada hábito vira um grupo, com os sete dias numa linha; a tabela e a leitura continuam as mesmas, por isso os papéis vêm escritos.

## No Mac, sem internet ([ADR 0079](../../docs/adr/0079-habitos-sem-internet-no-mac.md))

- Marcar e desfazer entram na fila do Mac, com ou sem internet. A marca leva o dia da conta na hora do clique.
- A leitura sai da cópia quando falta internet ou há marca por enviar. A marca que parou não aparece no dia: a tela mostra o que o serviço tem e uma linha diz qual parou, por quê, e deixa descartar.
- O dia que este aparelho confirmou e outro mudou ganha um aviso, no Mac e no navegador. Não há escolha a fazer: vale a última ação que o serviço recebeu.
- Sem internet, "Novo hábito", editar e "Desarquivar" ficam parados, com a frase de que é preciso internet.

## Regras da semana

- A semana começa na segunda, para todas as contas. O dia é o do fuso da conta. O hoje da tela vem do relógio da casca até o MC14-02.
- A meta é "vezes por semana", de 1 a 7, ou dias da semana escolhidos, em que o número é o de dias ([ADR 0146](../../docs/adr/0146-habitos-por-dia-da-semana.md)). Ela tem vigência por semana: mudar vale da semana corrente, inteira, em diante. As passadas guardam a delas.
- Com dias escolhidos, a semana se cumpre com todos eles marcados. Marcar fora deles é permitido e conta como extra: não cumpre, não quebra e não entra no postal.
- Hoje conta o hábito com dias só quando hoje é um deles, ou quando foi marcado.
- Um dia conta uma vez.
- Marca-se do dia de hoje para trás, até a segunda da semana em que o hábito nasceu. O futuro não se marca.
- Com um dia parado e a meta por cumprir, a semana é pausada: não é falha nem sucesso. A meta já cumprida continua cumprida. Retomada na própria semana, ela segue em andamento até acabar.
- Arquivar para o hábito como a pausa: as semanas arquivadas também não são falha. O que foi marcado continua no histórico do mês.
- Sequência é o número de semanas seguidas com a meta cumprida. A corrente só soma quando cumpre, e não quebra antes de acabar. A pausada não soma nem quebra. Na semana em que o hábito nasceu, a tela diz "Primeira semana".
- A meta da semana na tela soma os hábitos em andamento, sem os de semana pausada. Passar da meta não infla o total.

A regra consultou o módulo de hábitos do projeto anterior, sem copiar código: ele não tem licença declarada.

## Personagem e postais ([ADR 0144](../../docs/adr/0144-personagem-e-postais-de-habitos.md))

- A aparência é uma por conta, em listas fechadas: corte, cor do cabelo, óculos, cor da pele do desenho (`tom_1` a `tom_4`), camiseta e a chave que mostra o personagem e os postais. A linha nasce quando a pessoa salva; antes disso vale `APARENCIA_INICIAL_DO_PERSONAGEM`. Ocultar não apaga nada.
- O tom é cor do desenho: o código é neutro e nada se infere dele.
- O postal não se guarda. É um por hábito que já cumpriu a meta quatro semanas seguidas, com o dia que fechou a quarta. `montarRotina` entrega os `postais` do mais antigo para o mais novo, com os de hábitos arquivados junto.
- Corrigir um registro tira, devolve ou muda o dia do postal. Quebrar a sequência depois não o tira. A semana pausada não soma nem quebra.

Testar: `pnpm vitest run modules/habitos` (os testes com banco precisam do Docker).

Cliente de fora do aplicativo, com `habitos.ler` e `habitos.escrever`, lê, cria, edita, marca, pausa e arquiva. Nenhum comando de hábitos apaga de vez, então nenhum deles é reservado com `soNoAplicativo` (ADR 0029). O personagem é: só o aplicativo o lê e muda.

A cópia inclui hábitos, metas, marcas, períodos parados e a escolha do personagem, com rótulos de leitura. Tudo é lido no mesmo retrato do módulo. **Ameaça:** uma leitura sem filtro revelaria hábitos de outra conta. **Motivo:** cada consulta filtra o titular e o banco aplica a política por linha. **Limite:** esta leitura materializa o módulo antes de escrever suas páginas.

A porta de interface fornece a montagem do primeiro hábito, com a meta inicial de três dias por semana.
