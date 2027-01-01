# OP-01 · Ambientes e publicação

Provado nesta máquina, com dados inventados. **Nada foi publicado fora dela e nenhuma conta foi criada.** O registro do último ensaio inteiro está em [ensaio.md](ensaio.md).

## Terceira correção

Os quatro casos devolvidos tinham a mesma raiz: cada caminho decidia sozinho quando apagar a pendência. Agora há uma regra, em `infra/publicacao/lib/pendencia.ts`, e uma função só que apaga.

| Ponto | Prova | Resultado |
|---|---|---|
| Os quatro casos, e a regra | `tests/pendencia.banco.test.ts`: 141 linhas, cada passo de publicar e de voltar cortado antes, cortado depois, recusado, com a resposta perdida e com o efeito atrasado. Contra o código anterior, 81 das 141 reprovaram, parte delas só por faltarem os métodos novos da porta | **Cumprido contra o simulador**: em toda linha, ou há pendência e a próxima publicação recusa, ou o que está no ar está aprovado e saudável; e toda pendência teve saída |
| Troca em andamento | `lastAliasRequest` do projeto, com `?rollbackInfo=true` ([referência](https://vercel.com/docs/rest-api/projects/find-a-project-by-id-or-name), lida em 26/12/2026), e prazo de 15 minutos quando ele não prova que terminou | **Cumprido contra o simulador** |
| Pendência sem resposta de fora | `tests/pendencia.banco.test.ts`, `tests/hospedagem-vercel.test.ts` | **Cumprido.** Nem a tela mostra resposta crua: da API saem o número e o código; do programa `vercel`, o comando e o número. O preço é que o motivo de uma falha passa a ser lido no painel |
| Ensaio de ponta a ponta com a regra nova | [ensaio.md](ensaio.md): as oito etapas, na hospedagem local e no simulador, 1587 s. A etapa que repete a publicação depois de uma queda passou a exigir a recusa e o `consertar` | **Cumprido**. Na Vercel de verdade, nada foi medido |
| Lista sem `.next` | [o que criar](../../operacao/o-que-criar.md#o-que-conferir-na-primeira-publicação) | **Feito** |
| Restauração | [roteiro](../../operacao/restaurar.md) e teste que apaga a pendência | **Cumprido** |

Decisões que mudam o que se via antes:

- O ambiente seguinte passa a exigir a versão aprovada **e ainda atendendo** no anterior. Sem isso, uma aprovação que a hospedagem não deixou retirar valeria depois de um retorno. Na hospedagem local, deixa de ser possível levar à produção uma versão que o ensaio já trocou por outra.
- `consertar` agora aprova a versão no ar que passa na saúde. Antes só liberava.
- Uma publicação recusada sem registro na Vercel (o pedido nem chegou) segura a próxima por 15 minutos.
- Com a versão no ar sem passar na saúde, uma publicação que falhe deixa pendência: ela só sai com a saúde de volta ou com `voltar`.
- A primeira publicação de um ambiente sai do endereço também quando só a aprovação não grava.
- O banco que falha no meio não segura a troca que desfaz uma falha, nem o `voltar`: a pendência que já estava gravada continua e segura a próxima publicação.
- A recusa do plano gratuito ao segundo retorno é reconhecida pelo texto do programa (`upgrade to pro`); se ele mudar, sai a mensagem genérica.
- "A troca terminou" compara a hora que a Vercel dá ao pedido com a desta máquina. Um relógio muito adiantado lá, maior que o intervalo entre duas publicações, encurtaria a espera.

Não documentado pela Vercel, e por isso só a conta confirma: se `lastAliasRequest` é escrito assim que o pedido é aceito; se o programa deixa retirar o domínio de produção; e a unidade de `requestedAt` (se não for milissegundos, a troca cai no prazo).

## Ensaio no código atual

**Incompleto.** Passaram as etapas `preparar` (a versão A publicada no ensaio) e `producao`. As outras seis não rodaram: cada publicação compila o Next, e isso deixou de rodar nesta máquina por falta de memória. Nas publicações feitas, a verificação inteira da versão também não rodou aqui. [ensaio.md](ensaio.md) continua sendo o registro do último ensaio inteiro, de código anterior.

## Compatibilidade depois da privacidade

O inventário que veio com a privacidade compara o catálogo, coluna por coluna, com o que o código declara. Rodado pela versão anterior contra uma coluna nova, reprovou 4 testes: toda publicação que acrescentasse coluna pararia. Ele sai da compatibilidade (`tests/oficina.test.ts`, vermelho antes); a `isolamento.banco` continua e passou com a coluna nova. Não se mediu tabela nova: a lista exata de políticas da `isolamento.banco` pode reprovar uma que o executor da fila precise atravessar.

**Tabela nova, medida em 30/12/2026.** A versão no ar, contra um esquema com duas tabelas novas (`menu_preferences` e `habit_characters`), reprovou três testes além do inventário: `inventario-exclusao.banco`, `eliminacao-com-dados.banco` e o caso "não mostra a B nem deixa B mexer em linha de A" da `isolamento.banco`. Os três pedem que o código conheça cada tabela. Com um exemplar de cada tabela nova, a mesma versão passou nos dois últimos, na exclusão da conta e no resto da `isolamento.banco`, três vezes seguidas: ela isola e apaga as linhas novas. Por isso os três saem da compatibilidade. Neste Mac, com carga de 24 a 41, outros testes da mesma rodada estouraram 20 e 25 s, e passaram no GitHub: a compatibilidade ganhou a folga do `verificar`.

## Lista de exceções das migrações

| Item | Prova | Resultado |
|---|---|---|
| Depois de uma publicação aprovada na produção, linha da lista não passa migração pendente | `tests/publicar.banco.test.ts`, `tests/migracoes.test.ts` | **Cumprido contra o simulador** |
| A recusa diz o caminho em duas etapas, com os arquivos de exemplo | `tests/migracoes.test.ts` | **Cumprido** |

O arquivo de exemplo 0405 também retira duas regras antigas: essa parte dele só passa pela lista.

## Oitava correção

Antes da correção reprovavam um caso de troca em andamento e dez de saúde; os casos vizinhos já passavam.

| Item | Prova | Resultado |
|---|---|---|
| Toda falha de saúde depois de promover restaura a implantação anterior; falha só ao gravar a aprovação deixa a nova, com pendência | `tests/publicar.banco.test.ts`, nas duas hospedagens: sobre outra versão, repetindo a mesma, primeira publicação, retorno que também falha e gravação recusada | **Cumprido contra o simulador** |
| Uma leitura só grava o pedido e decide: troca em andamento, ou leitura que não vem, recusa antes do envio e sem pendência falsa; `voltar` segue | `tests/pendencia.banco.test.ts` | **Cumprido** |

A retirada da versão nova é tentada uma vez por publicação: se o retorno também falha, fica a pendência, que manda consertar.

## Sétima correção

Um teste por item, os nove vermelhos antes.

| Item | Prova | Resultado |
|---|---|---|
| Republicar a mesma versão e falhar na saúde volta à implantação de antes, e ela recupera a aprovação pela regra única | `tests/publicar.banco.test.ts`, `tests/hospedagem-local.test.ts` | **Cumprido contra o simulador** |
| Com troca em andamento na hospedagem, a promoção não é pedida; `voltar` segue | `tests/pendencia.banco.test.ts` | **Cumprido** |
| Religar com outra configuração é outra implantação; só o resumo é gravado | `tests/hospedagem-local.test.ts` | **Cumprido** |
| De pedidos iguais, só o prazo do último libera | `tests/pendencia.banco.test.ts` | **Cumprido** |
| Só `promote` e `rollback` são lidos | `tests/hospedagem-vercel.test.ts` | **Cumprido contra o simulador** |
| Sem o banco e já no destino, a mensagem manda consertar | `tests/pendencia.banco.test.ts` | **Cumprido** |
| `--liberar-versao` é validada antes de ir à tela ou ao registro | `tests/comando.test.ts` | **Cumprido** |

## Sexta correção

A decisão de aprovar estava em `voltar` e em `consertar`, com regras diferentes, e a prova era presumida. Agora há uma regra pura, `lib/aprovacao.ts`, e um lugar só que aprova.

| Critério | Prova | Resultado |
|---|---|---|
| Uma regra, com tabela própria | `tests/aprovacao.test.ts`: as 96 combinações dos fatos. Tirando cada condição, uma por vez, ao menos um teste reprova | **Cumprido** |
| Um só lugar aprova | `tests/aprovacao.test.ts` procura a chamada em `infra/publicacao` | **Cumprido** |
| Prova gravada, por versão e implantação; `voltar` retira antes de trocar e não aprova sem prova | `tests/pendencia.banco.test.ts`, `tests/publicar.banco.test.ts` | **Cumprido contra o simulador** |
| Produção relê o ensaio, recusa troca em andamento ou retorno que falhou, e o workflow recusa ensaio com pendência | `tests/publicar.banco.test.ts`, `tests/workflows.test.ts` | **Cumprido contra o simulador** |
| O domínio tem de responder pela implantação que se aprova | `tests/saude.banco.test.ts` | **Cumprido nos testes.** O ensaio de ponta a ponta não foi rodado neste código: [ensaio.md](ensaio.md) é de antes da regra única |
| As contraprovas da revisão | entraram como testes, com o resultado seguro. Elas reproduziam os defeitos no código anterior; os testes daqui foram escritos depois da correção | **Cumprido** |
| `pendencia.ts` menor | de 375 para 256 linhas. O que saiu foi para `registro.ts` e `aprovar.ts`: a soma cresceu | **Cumprido** |

Três condições de `oQueFalta`, em `lib/pendencia.ts`, podiam sair sem que um teste reprovasse. Cada uma ganhou um caso de queda em `tests/pendencia.banco.test.ts`, e nos três a publicação seguinte é recusada sem mover nada:

| Falta saber, ou ainda acontece | O que se faz |
|---|---|
| O que está no ar não se lê | a pendência fica |
| Nada consta no ar e o endereço ainda responde | a pendência fica, e o `consertar` diz isso |
| Um retorno mandou tirar o que atendia, sem saber o nome | a pendência fica; o `consertar` registra a versão como tirada e não a aceita sozinho: quem opera volta de novo ou a libera pelo nome |

## Quinta correção

O parecer sobre o estado anterior apontou um conceito que faltava: o fim de uma troca era deduzido pelo último pedido da hospedagem e por duas horas de máquinas diferentes.

| Ponto | Resultado |
|---|---|
| Cada pedido tem identidade | A pendência guarda uma lista: tipo, versão de destino, retrato do que a hospedagem mostrava antes e hora no relógio do banco. `trocaPedidaEm` e `aprovacaoPedidaEm` saíram |
| Identidade na Vercel | Não há identificador de pedido documentado. A marca é `type`, `fromDeploymentId`, `toDeploymentId` e `requestedAt` juntos ([referência](https://vercel.com/docs/rest-api/projects/find-a-project-by-id-or-name), lida em 26/12/2026; o esquema veio de um resumo da página, não do texto literal). A hora dela só distingue um pedido do outro |
| Em andamento | Bloqueia sem prazo, e a mensagem manda olhar o painel |
| Anotação ilegível | Vira pendência indeterminada: bloqueia a publicação e o conserto resolve pelas mesmas provas |
| `error.code` | Só os seis códigos genéricos [documentados](https://vercel.com/docs/rest-api/errors) saem |
| Produção recusa o que o ensaio já trocou | Fica; o motivo e o caminho estão no [README](../../../infra/publicacao/README.md#a-produção-recusa-o-que-o-ensaio-já-trocou) |

O que só uma conta responde está nos itens 13 a 16 de [o que criar](../../operacao/o-que-criar.md#o-que-conferir-na-primeira-publicação).

## Quarta correção

Conferindo o que o conserto aprova, apareceram dois caminhos para uma versão recusada ficar aprovada.

| Ponto | Prova | Resultado |
|---|---|---|
| O retorno não acontece, e o conserto aprova de novo a versão que se queria fora | `tests/pendencia.banco.test.ts`, "a versão que alguém mandou tirar" | A ordem fica anotada em `publicacao.tiradas`, atravessa as pendências e só sai por confirmação com o nome |
| O conserto aprova na produção o que nunca passou no ensaio | "ambiente que depende de outro", e a tabela inteira repetida com o ensaio já adiante | Sem prova lida no anterior ou anotada antes da troca, não aprova |

Decisões que mudam o que se via antes:

- Um `voltar` recusado (sem anterior, ou segundo retorno no plano gratuito) deixa pendência e retira a aprovação da versão que atende. Sai confirmando o nome.
- A versão tirada não é publicada de novo sem a confirmação.

Sem o banco, o `voltar` não consegue anotar a ordem: os comandos avisam para rodá-lo de novo antes do `consertar`. Uma cópia antiga do banco perde as ordens dadas depois dela.

## Segunda correção

A regra das três trocas de versão é uma: **quando não dá para saber o que está no ar, nada avança, e o estado fica gravado como indeterminado até alguém consertar.**

| Critério | Prova | Resultado |
|---|---|---|
| 1. Primeira publicação interrompida | `tests/hospedagem-local.test.ts`, com o processo morto em cada fronteira (3 vermelhos) | **Cumprido**: a candidata sai da rota, grava "nada no ar" e publicar de novo funciona |
| 2. Três respostas; "não sei" para antes de migrar | `tests/hospedagem-vercel.test.ts` e `tests/publicar.banco.test.ts` (18 vermelhos) | **Cumprido contra o simulador** |
| 3. Aprovação só depois da última saúde; resposta perdida, promoção tardia e volta que falha | os mesmos dois arquivos (17 vermelhos) | **Cumprido contra o simulador e a hospedagem local** |
| 4. Função criada ou trocada sai pelo nome, também no resumo do workflow | `tests/migracoes.test.ts` e `tests/publicar.banco.test.ts` (7 vermelhos) | **Cumprido**. O resumo foi provado com um arquivo no lugar do do GitHub |
| 5. Na saúde só sai commit ou versão | `tests/saude.banco.test.ts` (3 vermelhos) | **Cumprido** |
| 6. Lista para o responsável | [o que criar](../../operacao/o-que-criar.md#o-que-conferir-na-primeira-publicação) | **Feito**: os 11 itens e mais um, o do endereço de aprovação |

Uma expectativa antiga mudou por causa do critério 3: se a promoção responde com erro e a versão nova já atende, o comando agora confere a saúde e segue, em vez de voltar. O teste da saúde passou a usar um valor com formato de commit, por causa do critério 5.

**Ensaio**: rodaram só as etapas `preparar`, `producao` e `workflow` ([registro](ensaio-cor2.md)), com a máquina disputada por outros programas. **Não** rodaram de novo `b-no-ensaio`, `queda`, `repetir`, `defeito` e `retorno`; o que cobre os caminhos novos delas são os testes.

## Correções do parecer

Cada item começou por um teste que falhava, e tem o seu commit.

| Critério do parecer | Prova | Resultado |
|---|---|---|
| 1. Segredo de outro ambiente, vazio, curto ou diferente do anotado é recusado antes de qualquer conexão; um comando sorteia e mostra só as impressões | `tests/alvo.test.ts` (16 vermelhos antes); ensaio: segredo de saúde do ensaio e só espaços na produção | **Cumprido** |
| 2. `EXECUTE` dentro de `DO` é recusado; o de `GRANT` e o de gatilho passam | `tests/migracoes.test.ts` (9 vermelhos) | **Cumprido**. O `DO` com corpo entre aspas simples, que passava sem ser lido, também é recusado. O corpo de uma função continua sem ser lido, e desde a segunda correção ela sai pelo nome |
| 3. A exceção vale para nome e resumo juntos | `tests/migracoes.test.ts` (2 vermelhos) | **Cumprido** |
| 4. A troca de versão só vale com o estado gravado, e reiniciar conserta nos dois sentidos | `tests/hospedagem-local.test.ts` (4 vermelhos, e 2 dos comandos) | **Cumprido** na hospedagem local, com falha de escrita provocada e o estado montado à mão; a máquina não foi desligada no meio. Na Vercel não há troca em duas etapas |
| 5. Versão que não resolve vira "versão inválida", sem o texto digitado | `tests/comando.test.ts`, com o comando de verdade (1 vermelho) | **Cumprido** |
| 6. Adaptador da Vercel com simulador; token só no ambiente; falha em cada passo; workflow de ponta a ponta contra o simulador | `tests/hospedagem-vercel.test.ts`, `tests/publicar.banco.test.ts`, ensaio: etapa `workflow` | **Cumprido contra o simulador**. Nada foi conferido com uma conta. A instalação do programa, que o workflow faz antes, não rodou |
| 7. O teste exige as três travas da produção juntas | `tests/workflows.test.ts`, tirando uma trava por vez | **Cumprido**. O teste anterior já pegava a falta da `main` e da confirmação, e deixava passar a do evento manual |

## Adaptador da Vercel

Construído pela documentação oficial, lida em 26/12/2026, e provado contra `infra/publicacao/tests/vercel-falso.ts`, que faz o papel do programa `vercel`, da API e dos endereços. **Um simulador prova o que o adaptador pede e o que faz com cada resposta. Não prova que a Vercel responde assim.**

| Uso | Onde está documentado |
|---|---|
| `vercel env add <nome> --environment production --sensitive --force --yes`, valor pela entrada padrão | [env](https://vercel.com/docs/cli/env) |
| `vercel deploy --prod --skip-domain --yes --meta --env`, com o endereço na saída | [deploy](https://vercel.com/docs/cli/deploy) |
| `vercel promote <endereço> --yes --timeout 5m` | [promote](https://vercel.com/docs/cli/promote) |
| `vercel rollback <id> --yes --timeout 5m` | [rollback](https://vercel.com/docs/cli/rollback) |
| `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` no ambiente | [opções gerais](https://vercel.com/docs/cli/global-options) |
| `vercel alias set` e `vercel alias remove --confirm-name`, para a aprovação | [alias](https://vercel.com/docs/cli/alias) |
| 404 com o código `not_found` é o único "não existe" | [erros da API](https://vercel.com/docs/rest-api/errors) |
| `GET /v9/projects/{id}?rollbackInfo=true`, para a última troca | [projeto](https://vercel.com/docs/rest-api/projects/find-a-project-by-id-or-name), [retorno](https://vercel.com/docs/instant-rollback) |
| `vercel alias remove <domínio> --confirm-name`, para tirar do ar a primeira publicação sem prova | [alias](https://vercel.com/docs/cli/alias) |
| `GET /v4/aliases/{domínio}`, para saber o que está no ar | [alias](https://vercel.com/docs/rest-api/aliases/get-an-alias) |
| `GET /v13/deployments/{id ou endereço}`, para os metadados e o `readySubstate` | [publicação](https://vercel.com/docs/rest-api/deployments/get-a-deployment-by-id-or-url) |
| `x-vercel-protection-bypass` para abrir a candidata | [proteção](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation) |

## O que só a conta confirma

A lista, com o que olhar e o que fazer se der errado, está em [o que criar](../../operacao/o-que-criar.md#o-que-conferir-na-primeira-publicação).

## Limites que valem saber

- O programa `vercel` é instalado no workflow em versão fixa (69.10.0), **fora do arquivo de trava**: a integridade dele e das dependências não é conferida. A alternativa é ele entrar nas dependências do projeto, o que o coloca em toda instalação.
- As variáveis do projeto são gravadas antes do `deploy`. Se a publicação falha depois, o projeto fica com os valores novos; a publicação no ar não muda, porque usa os dela.
- "Passou no ensaio" é, na Vercel, o endereço `aprovada-…vercel.app` do projeto do ensaio apontar para a versão. Que um endereço desses sobreviva às publicações seguintes não está documentado. O token da produção precisa alcançar o projeto do ensaio.
- A pendência fica numa tabela (`publicacao.pendencia`) no banco do próprio ambiente, fora das migrações do produto. Com o banco fora do ar ela não se grava: publicar não roda, e voltar roda sem anotar.
