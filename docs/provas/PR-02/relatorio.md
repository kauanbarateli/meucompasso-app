# PR-02 · Sincronização sob falhas

## Resultado

A primeira revisão devolveu a entrega com onze itens; a segunda, com mais cinco pontos. Os dois conjuntos foram feitos. A cada rodada o conferente passou a olhar mais do lado da pessoa, e a bateria achou defeitos que a revisão não tinha visto: seis na primeira e dois na segunda. No código final, já com a `construcao` junta (`4168550`), 10 mil sequências de 120 passos e 2500 de 400 não violaram nenhuma invariante.

Tudo foi provado em memória, com uma comparação contra o serviço no Postgres. Nada aqui prova SQLite, rede real, ponte com o Swift ou tela.

## O que a prova anterior não via, e por quê

| O que escapava | Por que a bateria não via |
|---|---|
| Salvar uma tela aberta antes da busca cobria o que a pessoa não viu | O simulador registrava na mesma hora em que lia a cópia: tela e cópia nunca divergiam |
| Restauração apagava texto confirmado | A invariante **dispensava** o "recebido" que sumia depois de restaurar |
| Página atrasada fazia a cópia voltar | A troca de motor matava o antigo, e nada conferia se a cópia andava para trás |
| Um pedido virava duas coisas | A invariante contava efeito por operação, não por pedido da pessoa |
| Texto digitado sumia na escolha | A escolha da pessoa dispensava tudo o que ela fizesse sumir |
| Módulo desativado e recusa sem recibo travavam a fila | O servidor simulado nunca recusava um comando sem recibo |
| Lote ou página grande demais | Não havia limite em bytes nem texto grande |
| Servidor em memória aceitava o que o de verdade recusa | Os dois nunca tinham rodado o mesmo roteiro |

A causa comum: o conferente tinha sido escrito olhando o protocolo (fila, recibo, efeito), e não o que a pessoa vê e escreve.

## A segunda revisão

| # | O que faltava | O que mudou | Onde se confere |
|---|---|---|---|
| 1 | "Enviar" por um cartão antigo mandava campo que a pessoa não tocou, e podia gravar por cima | Só saem os campos das pendências presas e as correções. O branco do formulário de criação não conta. O confirmado não se refaz nem sai da fila, e o cartão o mostra | `escolha.test.ts` |
| 2 | Os roteiros do Postgres não comparavam nada: a criação sem os três campos era recusada nos dois lados | Criação com o registro inteiro, com "applied" exigido em toda criação do preparo. Entraram concluir, reabrir, `after` de outro registro e identificadores fora do formato. O servidor em memória passou a recusar o que não é UUID | `modules/tarefas/tests/sincronizacao.banco.test.ts` (29 roteiros) |
| 3 | O conferente escondia perda | Descartar só libera o que estava preso; todo campo do catálogo de criação é vigiado; exclusão só sai da fila com "não encontrado"; tudo o que sai tem de ter sido digitado ou escolhido naquele campo; o confirmado só sai quando a cópia o traz | `simulacao.ts`; os sete plantios do revisor, abaixo |
| 4 | Comandos recusados na frente seguravam o resto sem aviso | Só o limite para o envio inteiro. A recusa fica na pendência, o registro diz `envio_parado`, e `LOTES.md` diz o que segura o quê | `recusa.test.ts` |
| 5 | Relatório com lacunas e afirmações maiores que a prova | Este texto; época e retenção no ADR 0018; exemplo de criação completa no contrato | |

Os dois defeitos a mais, achados pelo conferente novo antes de qualquer correção:

| Falha | Correção |
|---|---|
| **Perda.** Ao refazer um comando a partir da criação, o campo que ficou em branco no formulário apagava o que o servidor ganhou depois | O branco da criação não é escolha |
| **O confirmado sumia da tela.** Uma página pedida por um motor antigo antes do envio, e entregue depois do recibo, aposentava a operação sem que a cópia a tivesse | A página só aposenta o que já estava confirmado quando foi pedida |

Também apareceu, no teste dirigido, que "descartar" levava uma exclusão já confirmada, presa na fila depois de uma recusa: o registro voltava à tela até a busca seguinte. O confirmado agora fica.

**Limite aceito.** Texto da própria pessoa que estava na fila, e que o formulário antigo não mostrava, some quando ela manda enviar: vale o último que ela escreveu em cada campo.

## Os itens da devolução

| # | Item | O que mudou | Onde se confere |
|---|---|---|---|
| 1 | O visto é o da tela | `registrar` (editar, excluir) e `resolver` (enviar) recebem valor e versão mostrados; sem isso, recusam | `tela.test.ts` |
| 2 | Restauração não apaga texto calada | Na época nova, "recebido" volta a "pendente", mesma operação; a dispensa saiu do simulador | `restauracao.test.ts` |
| 3 | Página atrasada não entra | A página só vale se nenhuma outra entrou desde o pedido; `encerrar()`, depois do qual nada grava | `atrasada.test.ts` |
| 4 | Teto em bytes | Lote até 100 comandos e 200 KB; página até 500 registros e 700 KB; recusa por tamanho corta o lote; comando grande demais é recusado ao registrar | `tamanho.test.ts` |
| 5 | Criação completa | O motor recusa criação sem todos os campos; regra em `LOTES.md` | `criacao.test.ts` |
| 6 | Invariantes novas | "Um pedido nunca vira duas coisas", "todo valor digitado está à vista" e "a cópia não anda para trás" | `simulacao.ts` |
| 7 | Recusa sem recibo | Módulo desativado não segura os outros; `invalido` vira "precisa de atenção" | `recusa.test.ts` |
| 8 | Enviar de novo é a mesma operação | Identificador novo de registro só em "enviar como nova". A operação é nova quando o conteúdo muda ou a antiga deixou de proteger (achados 2 e 5 abaixo) | `reenvio.test.ts` |
| 9 | `LOTES.md` sem adivinhação | Rotas, registro inteiro em `fields`, códigos que recusam o pedido, limites e época; exemplos com os nomes do módulo | `contrato.test.ts` |
| 10 | Servidor em memória igual ao de verdade | As diferenças listadas, com os roteiros comparados comando a comando nos dois (ver o ponto 2 da segunda revisão: na entrega anterior eles quase não comparavam) | `servidor.test.ts`, `sincronizacao.banco.test.ts` |
| 11 | Textos | README, glossário (época, pendência, rascunho); um `motorCom` só | |

Os testes dirigidos novos foram rodados contra o motor, o protocolo e o servidor anteriores, com um remendo só para o nome de uma opção do servidor: 47 falharam e 8 passaram, de 55. Os escritos depois, para os achados abaixo, foram vistos falhar sem a correção de cada um.

## Achados desta rodada, além da devolução

| Falha | Como apareceu | Correção |
|---|---|---|
| **Perda.** Correção enviada sem onde gravar (registro já excluído, ou cadeia que termina em exclusão) era jogada fora | Invariante do texto à vista | A correção fica em rascunho |
| **Duplicação.** Operação entregue há mais de 90 dias saía de novo, sem recibo no servidor: a edição era aplicada duas vezes, e a criação voltava como recusada, a um passo de virar outra tarefa | Sondagem com sequências longas, "efeito repetido" | Volta para conferência; a escolha cria uma operação nova sobre o que a pessoa vê |
| **Perda.** O cartão mostrava como "o outro lado" uma edição que ainda não tinha saído do aparelho. Se ela não saía, "enviar" sobre aquele cartão apagava o que estava no servidor e a pessoa nunca viu | Semente 1103860, "exclusão apagou o que a pessoa não viu" | O outro lado tem só a cópia e o confirmado |
| **Cópia voltava no tempo.** Uma primeira carga pedida por um motor antigo entrava quando o cursor voltava a nulo, depois de restaurar ou de o diário ser podado | Semente 701264, "voltou para uma época anterior" | A página só vale se nenhuma outra entrou desde o pedido (contador nos marcos do armazém) |
| **Perda.** Exclusão apoiada numa edição de antes da restauração apagava o que ninguém viu: a versão observada coincidia com a de outro conteúdo, e o servidor concluía que a edição partira do visto | Semente 916024, "exclusão apagou o que a pessoa não viu" | A pendência guarda a época da versão de que a cadeia parte, e a tela leva a da cadeia que mostra; exclusão de outra época pede conferência. A variante do formulário já aberto foi achada por raciocínio, não pela bateria |
| **Fila bifurcada.** Uma edição de tela antiga citava em `after` uma operação do meio da fila. A exclusão seguinte citava só essa ponta e passava mesmo com a mudança pulada recusada | Semente 1316647, "exclusão apagou o que a pessoa não viu" | A edição entra no fim da fila do registro; a exclusão continua citando o que a tela mostrava |

Na ordem da tabela:

- A segunda ajusta o item 8: a mesma operação vale enquanto o servidor guarda o recibo. Depois disso o identificador não protege.
- A terceira apareceu na primeira contagem final, e as três últimas nas sondagens seguintes. A cada falha a contagem recomeçou do zero, com sementes novas.
- Na sexta, o título apagado era um que a própria pessoa tinha escrito e visto. O que se corrige é a incoerência: com o formulário atual, as mesmas ações davam conflito.
- A quarta muda o mecanismo do item 3: comparar o cursor, como o item pedia, não basta.
- A quinta mudou a expectativa de um teste antigo (`nao-visto.test.ts`, "exclusão guardada"): ele esperava "conflito" vindo do servidor, e agora o aparelho segura antes, como "conferir". O que o teste protege não mudou: o título da web fica.

## As sequências sem explicação da restauração

O ensaio do revisor, refeito aqui sobre o código anterior com a correção do item 2 e os invariantes dele, deixou quatro sementes em 2000 (30, 1646, 1756 e 1861; na revisão eram três). As quatro contam a mesma história: a página é calculada **antes** de o servidor voltar e entregue **depois**. O aparelho ainda está na época antiga e aposenta o "recebido", como faria se a página tivesse chegado a tempo.

Ele não tem como saber da restauração nesse momento. É o mesmo caso de tudo o que foi confirmado e visto depois da cópia de segurança: perde-se com ela. Isso é um limite, não está resolvido, e está no README e em `restauracao.test.ts` ("página pedida antes e entregue depois"). O simulador só aceita que um "recebido" saia sem efeito no servidor quando o efeito foi apagado por uma restauração **e** o aparelho ainda está na época anterior; e, desde a aprovação, mesmo aí só depois de uma página que o trazia.

O caso irmão apareceu na contagem final da segunda rodada: a página de antes conta uma exclusão que a restauração desfaz. O aparelho aposenta a operação, e o registro volta na carga completa da busca seguinte, sem perda.

## Bateria

Cada sequência sorteia, a partir de uma semente, ações de três instalações, escritas diretas pela web e falhas de rede, processo, relógio e servidor. Tem telas e cartões deixados abertos e usados depois; motor trocado sem matar o antigo, que continua recebendo respostas; recusas sem recibo, de comando e de lote; "enviar como nova".

O catálogo do simulador é o de criar, editar e excluir uma `tarefa`, com os três campos do módulo e uma leitura parecida com a dele. **Não é o catálogo do módulo real:** concluir e reabrir não passam pelo motor em prova nenhuma (achado 10).

### Contagem

Feita no commit `4168550`, com a `construcao` de então junta. Depois dele, o motor, o servidor em memória e os contratos de exemplo não mudaram. Mudaram o texto de `LOTES.md`, os testes e o conferente, que ficou mais duro (ver "Depois da aprovação"): a contagem não foi repetida com ele.

| Sementes | Passos | Lotes, um por comando na fila | Violações |
|---|---|---|---|
| 4000001 a 4010000 | 120 | 2 de 5000 | 0 |
| 4100001 a 4102500 | 400 | 2 de 1250 | 0 |

A primeira contagem final desta rodada (sementes a partir de 3000001 e 3100001) falhou no último lote, nas sementes 3101434 e 3101562: "tirou da tela uma operação confirmada, sem lê-la". Era o conferente. Uma página respondida antes da restauração contava uma exclusão, chegava depois, e o conferente cobrava o registro do servidor restaurado. Ele passou a julgar pelo que valia na época que o aparelho conhece; o motor não mudou. As duas sementes estão em `sementes.test.ts`, e a contagem recomeçou com sementes novas. As contagens feitas sobre `6857d88` são do motor anterior e não contam.

### Depois da aprovação

A revisão apontou que o conferente ainda perdoava um sumiço: efeito levado pela restauração, aparelho na época antiga. Entrou a conferência mais dura que o revisor escreveu, com um aperto: o confirmado só sai da fila quando o ponto do diário em que a cópia está já o trazia, e a cópia ficou com ele, ou o registro não existia mais nesse ponto. A do revisor aceita a página que chegou ao aparelho; esta, só a que ele aplicou.

No caminho apareceu outra falta: o conferente prometia que "o confirmado continua na tela" e nunca olhava a tela. Agora lê a tela a cada gravação, inclusive para a exclusão confirmada.

Os quatro plantios de restauração do revisor, agindo só no aparelho que está na época antiga, em 2000 sequências de 120 passos e 500 de 400:

| Plantio | O que se mediu |
|---|---|
| Apaga o confirmado da cópia | Agiu em 12 e 5 sequências; acusado em 11 e 4. A que sobra é uma queda simulada antes de gravar: nada saiu |
| Não grava a página | Acusado em 11 e 3 sequências (antes, 4 nas de 120 passos) |
| Tela esconde o confirmado | Toda sequência em que a tela mudou foi acusada: 144 de 144 e 154 de 154. Antes, nenhuma |
| Página pedida antes do recibo aposenta | **Não chegou a agir.** O sorteio não junta época antiga com recibo entre o pedido e a página. A bateria não prova este; o defeito sem a condição de época é acusado por uma semente e um teste |

Amostra longa com o conferente final: 5000 sequências de 120 passos (a partir de 5000001) e 2500 de 400 (a partir de 5100001), 0 violações.

`LOTES.md` ganhou a exceção da exclusão feita por tela antiga junto de uma edição recusada (`recusa.test.ts`). O roteiro "criação com versão vista" passou a criar o registro inteiro: antes era recusado por outro motivo, e continuava passando com um servidor que aceitasse a versão.

`pnpm verificar` sobre `46bebc3`: 81 arquivos e 1082 testes, sem nenhum pulado; fronteiras sem violação. Depois dele mudou só este relatório.

## Defeitos plantados

Cada defeito foi posto, um por vez, numa cópia descartável do código, com o conferente final, numa amostra de 2000 sequências de 120 passos e os testes dirigidos. Os sete "do revisor" são os de `plantar.py` dele; três tiveram o trecho atualizado, porque o código mudou.

Sementes: quantas das 2000 violam invariante. Testes: quantos dos dirigidos falham.

| Defeito plantado | Sementes | Testes |
|---|---|---|
| **Do revisor** | | |
| Descartar leva o que veio antes do que está preso | 130 | 2 |
| A escolha perde o prazo | 78 | 1 |
| A tela antiga diz que viu a fila | 49 | 1 |
| Campo não mexido sai | 1905 | 2 |
| Confirmado sai na primeira de várias páginas | 1392 | 1 |
| Conflito engole a exclusão | 321 | 2 |
| Recibo de conflito não chega ao cartão | 3 | 2 |
| **Das correções da segunda rodada** | | |
| Escolha manda campo não tocado | 6 | 4 |
| Branco da criação apaga | 6 | 1 |
| Página pedida antes do recibo aposenta o confirmado | 1 | 1 |
| Descartar leva uma exclusão já confirmada | 0 | 1 |
| **Da primeira rodada** | | |
| Escolha duplica o pedido | 33 | 2 |
| Escolha perde o que veio antes na fila | 211 | 1 |
| Visto tirado da cópia | 131 | 3 |
| Página atrasada entra | 7 | 4 |
| Restauração apaga o confirmado | 128 | 3 |
| Correção sem destino some | 663 | 2 |
| Lote de outra época é aceito | 0 | 1 |
| Operação mais velha que o recibo é reenviada | 0 | 2 |
| Exclusão com versão repetida sai | 0 | 1 |
| Fila bifurcada | 0 | 1 |
| Cartão mostra o que não foi enviado | 0 | 13 |

**A bateria sozinha não pega tudo.** Seis defeitos deram zero em 2000 sequências de 120 passos. Em 500 de 400 passos, só o do cartão apareceu, numa semente: os outros cinco são segurados apenas pelos testes dirigidos. Os de época, retenção e versão repetida pedem uma ordem de acontecimentos que o sorteio quase nunca monta.

## Sementes

`sementes.test.ts` guarda as que já falharam. Uma semente só repete a mesma história enquanto o gerador não muda, e ele mudou nas duas rodadas. **As sementes antigas continuam rodando, mas já não provam as correções que as motivaram.** As desta rodada foram tiradas dos plantios acima e falham sem a correção de cada uma. Cada caso de motor tem também um teste dirigido.

## Critério da prova

| Critério | Onde se confere | Resultado |
|---|---|---|
| Dez mil sequências sem violar invariante | Contagem acima | 0 violações em 12.500 |
| Cada comando confirmado tem exatamente um efeito | Invariante; `envio.test.ts`, `reenvio.test.ts` | Atendido, salvo o limite da restauração acima |
| Clientes da mesma conta terminam com o mesmo estado | Invariante no fim de cada sequência | Atendido |
| Nenhum texto digitado some sem escolha da pessoa | Invariante do valor à vista | Atendido no simulado, salvo o limite aceito e o da restauração |
| Nenhum registro ou comando atravessa contas | Invariante a cada envio e gravação; `conta.test.ts` | Atendido |
| Comando parado além do prazo não sai sozinho | Invariante; `prazo.test.ts` | Atendido |

`pnpm verificar` sobre `4168550`: 69 arquivos e 717 testes, inclusive os com banco, sem nenhum pulado; fronteiras sem violação.

## Para o serviço, depois do FN-04

A frase do item 5 para o servidor:

> Em `criar`, o serviço recusa, com `invalido`, o comando cujo `changes` não traz todos os campos que o módulo declara para o tipo (em `tarefa`: `title`, `description` e `due_on`), em vez de preencher o padrão.

O FN-04, trazido no fim desta rodada, já cumpre isso pelo formato do módulo (`novaTarefa`, sem valor padrão), com recibo `rejected`. Não fica tarefa aberta.

## Não medido

- SQLite, rede real, ponte com o Swift, navegador, tela.
- Desempenho e memória com cópia ou fila grandes. Os limites em bytes são de partida.
- O motor ligado ao serviço: não há rota de sincronização. A comparação dos dois servidores é comando a comando e não cobre recebimento, página, cursor nem época.
- O que a simulação assume: pedido sem resposta vence em 5 minutos; restaurar descarta o que ainda não chegou; cada gravação no armazém é atômica; a página tem 2 registros; a escrita direta pela web atinge um registro de uma das contas.

## Achados fora do escopo

1. **O serviço decide "partiu do visto" só pelo número de versão** (`packages/servidor/lib/comando.ts`). Depois de restaurar, o número repete. O motor se protege; outro cliente que use `after` não estaria protegido. Lido no código, não executado contra o serviço.
2. **A época falta no caminho de um comando só.** O lote leva `epoch`; o envelope e `POST /api/v1/comandos`, não. A rota de sincronização precisa conferir a época.
3. **O serviço não distingue "identificador já usado" de valor inválido** na criação: os dois são recibo `rejected` com `invalido`. O motor oferece "enviar como nova" nos dois casos.
4. **O cliente supõe que o recibo dura 90 dias.** Quem apagar recibo antes disso abre a duplicação de novo.
5. **Restaurar perde o que foi confirmado e visto depois do ponto restaurado.** O cliente não reenvia o que já saiu da fila.
6. **O prazo de 60 dias conta também desde o último contato com o servidor.** Pede decisão, como antes.
7. **As rotas de `LOTES.md` são proposta.**
8. **`modules/tarefas` ganhou um teste e uma dependência de desenvolvimento** (`@app/sync`), fora das pastas deste ticket: o roteiro comum precisa do módulo, e `packages` não importa `modules`.
9. **O verificador de contratos compila cada esquema sozinho**; quem confere o envelope dentro do lote é o teste.
10. **O motor supõe um comando de edição por tipo.** A `construcao` trouxe `concluirTarefa` e `reabrirTarefa`, também de edição. Os dois servidores já concordam sobre eles; o motor não. Ao reenviar uma cadeia que junta conclusão e mudança de título, o motor usaria o nome de um só, e o serviço recusaria os campos que aquele comando não conhece: o texto ficaria em "corrigir", sem sair. Antes de ligar o motor, o catálogo precisa dizer que campos cada comando aceita. Lido no código, não executado.
11. **`comando.criar.exemplo.json` cria sem `description`**, e o módulo atual recusaria. Exemplo publicado não muda (a verificação recusa), então entrou `comando.criar-completo.exemplo.json` ao lado. O antigo continua lá.
12. **Num andar novo, `pnpm verificar` falha no `tsc`** até `next typegen` gerar `apps/web/next-env.d.ts`, que fica fora do Git. Sem ele, as imagens `.webp` da página pública não têm tipo. A `construcao` já o registra como em correção.
13. **Ainda não feito, de outros tickets:** apagar a cópia em `conta_excluida`, nota em `versao_antiga`, posição no quadro, espera crescente entre tentativas.
