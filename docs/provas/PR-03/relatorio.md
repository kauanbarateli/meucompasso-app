# PR-03 · Neon no uso real

Medido em 25 e 26 de dezembro de 2026, de um Mac no Brasil, e **não da região da hospedagem**. Só dados sintéticos, só em branches temporárias; a produção serviu de origem e não recebeu conexão.

## Resposta curta

- **O isolamento passa no Neon.** Na primeira passagem, 97 de 99 testes de banco passaram sem mudar nenhum. **A construção cresceu depois** (24 arquivos e 298 testes) e esses testes novos não rodaram no Neon. Das duas falhas, uma era do preparo e passou depois de corrigida. A outra, 300 gravações com prazo de 60 s, estoura pela distância até o banco. Nenhum teste foi mudado.
- **Com o perfil de uso suposto, cabem 8 pessoas na franquia gratuita.** Dez pessoas já gastam 105% das 100 CU-horas. É projeção, e não medida.
- **O primeiro pedido com o banco dormindo** levou de 1,6 a 2,2 s (seis amostras), abaixo dos 3 s.
- **A volta no tempo** trouxe a linha apagada de volta em 7 s.

## Critérios

| Critério | Comando ou teste | Situação |
|---|---|---|
| Um comando cria a branch, roda as suítes, grava as medidas e apaga | `node infra/neon/prova.ts --projeto <id> --parte suites` | **Cumprido** |
| O relatório separa medido de projetado | este arquivo | **Cumprido**: "Medido" e "Projetado" têm seções próprias |
| Limites que interrompem o serviço, com efeito e tempo até voltar | [abaixo](#limites-que-interrompem-o-serviço) | **Cumprido em parte**: o tempo até voltar depois de estourar a franquia é o da documentação, e não foi medido |
| A volta no tempo recupera uma linha apagada e diz quanto demorou | `--parte suites` | **Cumprido**: comando em 4,4 s, linha de volta em 7,1 s |
| Suítes do FN-02 passam no Neon sem exceção | `--parte suites` | **Cumprido em parte**: 98 dos 99 passaram (97 na primeira passagem e 1 na repetição). O outro estoura o prazo de 60 s daqui, por distância. **Pendente**: [as suítes todas, de dentro da região](#pendências) |
| Nenhuma consulta de pessoa usa papel que ignora políticas | `papeis.banco.test.ts` no Neon e atributos lidos no preparo | **Cumprido**: `app_service` e `app_person` sem `BYPASSRLS` e sem superusuário |
| Horas acordado para 1, 10 e 100 pessoas, e quantas cabem | `node infra/neon/grafico.ts` | **Só projetado**. **Pendente**: [os sete dias de uso](#pendências) |
| Primeiro pedido dormindo em até 3 s | `--parte sono` | **Cumprido, deste Mac**: seis amostras entre 1,6 e 2,2 s. Não inclui o servidor da aplicação ligando |

## Medido

Tudo abaixo saiu dos arquivos `*.json` desta pasta.

### Suítes

As dez suítes de banco que havia no commit medido (`09daecd` e anteriores), de `apps`, `modules` e `packages`, com os padrões e prazos do `vitest.config.ts`, quatro trabalhadores. O serviço (`app_service`) entrou pela conexão compartilhada; migração e administração, pela direta. As suítes de `infra/` ficaram de fora porque provam o contêiner.

| Passagem | Resultado | Duração |
|---|---|---|
| Contêiner local, mesmo comando (`--local`) | 99 de 99 | 6 s |
| Neon, primeira (`suites-primeira.json`) | 97 de 99 | 134 s |
| Neon, repetição só de `numeracao` (`suites-numeracao.json`) | 4 de 5 | 91 s |

As duas falhas da primeira passagem, ambas em `numeracao.banco.test.ts`:

1. **"quem grava depois só aparece depois de quem gravou antes": era do preparo.** O teste conta no `pg_stat_activity` quem espera trava. No contêiner o administrador é superusuário; no Neon, o papel que faz as vezes dele não via a espera das outras sessões. Passou a receber `pg_monitor` (`papeis.ts`), que não ignora políticas.
2. **"um leitor que acompanha gravações concorrentes não pula número nenhum": distância até o banco.** São 300 gravações da mesma pessoa, que entram em fila, e o teste tem 60 s. No contêiner local, com 30 ms de atraso em cada sentido, ele estoura do mesmo jeito e os outros quatro passam. Ele não foi mudado. De dentro da região da hospedagem a ida e volta é muito menor, mas isso não foi medido.

Depois de trazer a construção, o mesmo comando no contêiner passa em 298 de 298, em 24 arquivos. Os 14 arquivos novos (fila, trabalhos, autorização e outros) e as migrações que vieram com eles **não foram provados no Neon**: as quatro branches autorizadas já tinham sido usadas.

### Conexão compartilhada

- Vinte rodadas com duas conexões do serviço: a mesma conexão do cliente caiu em outra conexão do servidor 39 vezes, sobre 2 conexões do servidor. **Nenhuma sobra** de papel (`SET LOCAL ROLE`) nem de titular (`set_config(..., true)`) de uma transação para a seguinte.
- O que o produto usa passou pela compartilhada sem mudança: papel e titular por transação, nas suítes inteiras.

### `transaction_timeout`, como o FN-04 usa

`SET LOCAL transaction_timeout = '3s'`, igual nas conexões direta e compartilhada:

| Caso | Resultado |
|---|---|
| Um comando de 8 s | cortado aos 3,0 s (`25P04`) |
| Dez comandos de 0,8 s | cortado aos 3,0 s (`25P04`) |
| Transação parada 5 s | cortada; o comando seguinte falha |
| Controle de 1 s | confirma |

**O corte encerra a conexão**, e não só a transação. A conexão seguinte vem com o valor `0`. Quem usar o limite precisa aceitar que a conexão morre.

### Volta no tempo

Branch com prazo de validade: o comando respondeu em 4,4 s e a linha apagada estava de volta 7,1 s depois do pedido. O Neon guarda o estado anterior em outra branch, que o comando apaga junto. Uma segunda amostra, no reconhecimento, deu 4,4 s e 7,0 s.

### O que o Neon registra quando uma gravação é recusada

Só os parâmetros; o registro em si não pôde ser lido ([por quê](#não-medido)).

| Parâmetro | No Neon | No contêiner do projeto |
|---|---|---|
| `log_min_error_statement` | `panic`: o comando recusado não é escrito | `panic` |
| `log_error_verbosity` | `terse`: sem `DETAIL`, que traria a linha | `terse` |
| `log_parameter_max_length_on_error` | `0`: sem os valores | `0` |
| `log_statement`, `log_min_duration_statement` | `none`, `-1` | padrões |

O Neon já vem com os três valores que o projeto fixa no contêiner. O dono do banco consegue fixar `log_parameter_max_length_on_error`; os outros dois são de superusuário e não podem ser mudados. A mensagem de erro em si continua sendo registrada, e algumas mensagens do Postgres repetem o valor recebido.

### Sono, despertar e consumo

Duas passagens de três ciclos (`sono-primeiro.json` e `sono.json`). Em cada ciclo, seis minutos sem tocar no banco e depois um pedido da lista de tarefas (20 a 32 tarefas) à API com os módulos da aplicação, no próprio processo. O horário de início do servidor confirmou que o banco dormiu nas seis vezes. Ida e volta deste Mac ao banco: 54 e 58 ms.

| Passagem, ciclo | Primeiro pedido, banco dormindo | Banco de pé, conexão nova | Banco de pé, conexão aberta | Gravação |
|---|---|---|---|---|
| 1, 1 | 2.170 ms | 949 ms | 474–479 ms | 891–915 ms |
| 1, 2 | 2.055 ms | 932 ms | 474–481 ms | 895–915 ms |
| 1, 3 | 1.641 ms | 889 ms | 459–467 ms | 867–881 ms |
| 2, 1 | 2.065 ms | 890 ms | 476–484 ms | 891–915 ms |
| 2, 2 | 2.106 ms | 925 ms | 499–508 ms | 938–955 ms |
| 2, 3 | 1.596 ms | 983 ms | 476–480 ms | 898–919 ms |

O primeiro pedido inclui abrir a conexão; acordar o banco soma de 0,6 a 1,2 s a isso. Com a conexão aberta, uma consulta custa o equivalente a 8 ou 9 idas e voltas, e uma gravação a cerca de 16: daqui, é a distância que domina.

Na época da medida, o medidor conferia só o status da resposta. Os bytes mostram que as gravações entraram: a lista crescia 336 bytes a cada quatro tarefas. Hoje ele confere o recibo de cada gravação e o tamanho da lista, porque o serviço responde 200 também quando recusa.

**O contador de consumo atrasa.** Na segunda passagem, com leituras de cinco em cinco minutos, ele ficou em zero até 55 minutos depois do último pedido e mostrou o total na leitura dos 60:

| Na segunda passagem | Previsto pela conta do simulador | Contador do Neon |
|---|---|---|
| Tempo ativo | 1.304 s | 1.368 s (5% acima) |
| Computação | 326 CU-s | 348 CU-s |
| Saída | não previsto | 164 KB, com o preparo |

É uma amostra só, de 23 minutos, e nela a regra usada na projeção (de pé até cinco minutos depois de cada acesso) ficou perto do contador. Na primeira passagem, o roteiro parou no primeiro número diferente de zero (436 s ativos), que ainda era parcial; a branch foi apagada antes do total. O roteiro foi corrigido e a medida, repetida.

## Projetado

### Perfil suposto

Não há uso real para copiar. Cada pessoa, todo dia, entre 7h e 23h: aplicativo aberto por 8 h, quatro sessões de 30 min; em uso, pergunta a cada 5 min e grava a cada 10; em segundo plano, pergunta a cada hora. A reserva da fila consulta a cada 30 min, dia e noite. Conferências com Google e ClickUp não entram: ainda não existem. Tudo está em `PERFIL`, em `infra/neon/consumo.ts`.

A conta do tempo acordado reproduz as três linhas da tabela de [validação](#fontes) (122, 324 e 527 horas por mês), em teste.

### Horas acordado e franquia

![Projeção de horas acordado por tamanho do grupo](consumo.svg)

| Pessoas | Acordado por dia | CU-h por mês | Da franquia |
|---|---|---|---|
| 0, só a fila | 4,0 h | 30 | 30% |
| 1 | 6,2 h | 47 | 47% |
| 5 | 11,1 h | 85 | 85% |
| 8 | 13,0 h | 99 | 99% |
| 10 | 13,8 h | 105 | 105% |
| 100 | 16,7 h | 127 | 127% |

- **Cabem 8 pessoas** (8 ou 9, conforme a semente). O limite é 13,15 h acordado por dia.
- O que pesa é por quantas horas há alguém usando. Com 5 min entre as perguntas e 5 min para dormir, o banco não dorme enquanto alguém usa.
- Perguntar a cada 5 min em uso é proposta da arquitetura. Mudar esse intervalo sem mudar o tempo de sono não economiza abaixo de 5 min, e acima disso abre cochilos curtos.

### Saída de dados

Bytes contados no soquete do lado do serviço: 3,3 a 3,9 KB por consulta da lista (cresce com o número de tarefas) e 2,1 KB por gravação. Pelo perfil, cada pessoa faz 30,6 consultas e 12 gravações por dia: **0,13 a 0,15 MB por pessoa por dia**. Com 100 pessoas, cerca de 0,4 GB por mês, dos 5 GB; o limite só apareceria acima de 1,6 MB por pessoa por dia.

Não entram na conta: abrir conexão e o acréscimo da cifra. A consulta traz a lista inteira, e uma lista muito maior pesa mais.

## Limites que interrompem o serviço

Plano gratuito, pela [documentação do Neon](https://neon.com/docs/introduction/plans) (atualizada em 23/12/2026, lida em 25/12/2026). Os limites não apagam dados.

| Limite | Efeito | Como e quando volta |
|---|---|---|
| 100 CU-horas por projeto no mês | computação suspensa; conectar falha com `53000` | no mês seguinte, ou mudando de plano. Prazo depois de mudar: não documentado |
| 5 GB de saída no mês | computação suspensa; HTTP 402 | igual à computação |
| 1 GB de espaço por projeto | gravar e criar índice falham; ler e apagar seguem | ao liberar espaço ou mudar de plano |
| 10 branches | não cria outra | ao apagar uma ou mudar de plano |
| Volta no tempo: 6 h ou 1 GB de mudanças | não dá para voltar antes disso | não volta: é perda de alcance |
| Sono depois de 5 min sem uso (fixo) | o primeiro pedido espera o banco ligar | sozinho, no primeiro pedido: 1,6 a 2,2 s medidos deste Mac |

As branches temporárias gastam a franquia do mesmo projeto.

## Não medido

- **Consumo por sete dias, com 1, 10 e 100 pessoas.** O simulador está pronto (`--parte uso --pessoas N --dias 7`, um tamanho por vez). Rodar custa 10,8, 23,9 e 29,2 CU-h, acima do teto de 5 CU-h desta prova; por autorização, foram medidos três ciclos de sono.
- **Tempos a partir da região da hospedagem.** Só deste Mac.
- **O registro do Neon em si.** A visualização de registros não existe na região de São Paulo ([documentação](https://neon.com/docs/cli/logs), 23/12/2026).
- **Tempo até voltar depois de estourar a franquia**, e o efeito de estourar: não se provoca.
- **As outras nove suítes depois de `pg_monitor`.** A repetição rodou só o arquivo que falhou.
- **As suítes e as migrações que chegaram depois** com a construção (14 arquivos), e os tempos e bytes da API como ela está agora.
- **O tempo na aplicação publicada**: falta o servidor da aplicação ligando e a rede até o navegador.
- **Com que frequência o contador do Neon atualiza.** Só duas passagens, com atrasos diferentes. Para vigiar a franquia, não vale contar com o número na hora.

## Pendências

Dois critérios precisam de mais Neon, e as quatro branches autorizadas acabaram. Esperam o **projeto de ensaio do OP-01**, com os comandos abaixo, rodados em uma máquina na região da hospedagem, com o CLI do Neon instalado e com sessão.

**1. As suítes todas no Neon, sem exceção.** Faltam as 14 que chegaram com a construção, as migrações delas e o teste de leitura concorrente, que daqui estoura o prazo pela distância.

```sh
node infra/neon/prova.ts --projeto <id-do-ensaio> --nome-do-projeto <nome-do-ensaio> --parte suites --saida docs/provas/PR-03/ensaio/suites
```

**2. Os sete dias de uso.** Aqui o custo passava do teto de 5 CU-h. Um tamanho por vez, um depois do outro; os três somam cerca de 64 das 100 CU-h do mês.

```sh
node infra/neon/prova.ts --projeto <id-do-ensaio> --nome-do-projeto <nome-do-ensaio> --parte uso --pessoas 1 --dias 7 --teto-cu 12 --saida docs/provas/PR-03/ensaio/uso-1
node infra/neon/prova.ts --projeto <id-do-ensaio> --nome-do-projeto <nome-do-ensaio> --parte uso --pessoas 10 --dias 7 --teto-cu 26 --saida docs/provas/PR-03/ensaio/uso-10
node infra/neon/prova.ts --projeto <id-do-ensaio> --nome-do-projeto <nome-do-ensaio> --parte uso --pessoas 100 --dias 7 --teto-cu 32 --saida docs/provas/PR-03/ensaio/uso-100
```

- Rode dentro de um `tmux`: fechar o terminal é um sinal, e o comando apaga a branch e sai.
- Cada comando usa a própria pasta: o comando não grava por cima de resultado. Para repetir um, escolha outra.
- São quatro criações, o limite do comando por projeto. Uma que falhe conta, e repetir pede aumentar o limite em `temporaria.ts`.
- O contador do Neon atrasa até cerca de uma hora: confira o consumo de novo depois de cada rodada.
- Se um pedido ficar sem resposta, o comando não cria outra branch até `--limpar` confirmar ou o prazo dela vencer (nos sete dias de uso, 171 horas). Ver `infra/neon/README.md`.
- Se o processo morrer: `node infra/neon/prova.ts --projeto <id-do-ensaio> --nome-do-projeto <nome-do-ensaio> --limpar`.

### Só o Neon confirma

Estes quatro pontos não foram provados no Neon com o comando como está. Antes da primeira rodada, sem gastar criação, leia à mão o que a conferência vai exigir:

```sh
neon projects get <id-do-ensaio> --output json                 # id e name no primeiro nível
neon branches list --project-id <id-do-ensaio> --output json   # project_id, default, protected, created_at e, nas filhas, parent_id
```

**1. A mãe da cópia da volta no tempo.** A [documentação](https://neon.com/docs/guides/branch-restore) (atualizada em 22/12/2026, lida em 26/12/2026) só diz que uma branch filha continua filha, e não diz de quem a cópia é filha. O comando não depende de qual das duas é mãe de qual: se a cópia e a temporária são nomes que ele pediu, e a corrente de mães termina na branch padrão, apagar as duas está certo.

- **Se vier diferente**, com um nome que o comando não pediu no caminho, ou com uma corrente que não chega à padrão (a cópia sem mãe, por exemplo): a limpeza não apaga nada. Se o problema estiver na cópia, a volta no tempo também fica marcada como falha.
- **Na saída:** `FALHOU: A volta no tempo não deixou a cópia esperada.`; o `suites.json` é gravado com `voltaNoTempo.falhou`; as linhas `resta …` mostram as duas; e no fim vem `FALHOU: Recusado: não apago pr-03-…: não é filha da esperada: …`, com o nome em que a corrente parou ou que não foi pedido.
- **O que fazer:** apague as duas no console (primeiro a que for filha da outra) e rode `--limpar` para fechar o registro. A documentação não diz se a cópia herda o prazo da temporária: não conte com ele.

**2. O que a lista e o projeto mostram**, como lido no CLI instalado.

- **A branch aparecer logo depois de criada.** Se não aparecer: `Recusado: a lista do Neon não confirma a branch pr-03-…: não mostra o id da resposta uma única vez.`, sem a linha `criada`. O comando espera 5 s, relê e apaga se ela tiver aparecido; se não, acrescenta `há criação sem confirmação … rode --limpar`.
- **`created_at` em cada branch.** Se faltar ou tiver outro nome: `… não confirma a branch …: nasceu antes do pedido anotado, ou não diz quando nasceu. E a limpeza falhou: …`. Nada é apagado, e a branch fica até o prazo (3 h; no uso de sete dias, 171 h). Apague no console e rode `--limpar`.
- **`id` e `name` em `projects get`.** Se o formato for outro: `Recusado: --nome-do-projeto não é o nome que o Neon dá a este --projeto: nada foi escrito.`, mesmo com o nome certo. Nada é criado nem contado.

`project_id`, `default`, `protected` e `parent_id` também são exigidos e foram lidos do mesmo jeito: sem eles o comando recusa e diz o motivo. Uma criação que falhe nos dois primeiros itens acima conta entre as quatro.

**3. O preparo depois do `criarAcesso`** (`prepararNaTemporaria`). Ele rodou no Neon na versão medida; desde então mudaram a leitura do endereço, o erro (só com o código) e o objeto do banco entregue às suítes (escondido da inspeção). O endereço e o erro do preparo no Neon têm apenas a conferência de tipos; o objeto escondido também passou no ensaio `--local`.

- **Se vier diferente:** o comando apaga a temporária e não grava medida nenhuma. A criação conta.
- **Na saída:** `temporária apagada`, as linhas `resta …` só com a produção (`padrão=true`) e `FALHOU:` seguido de `Recusado: o endereço recebido não é o do papel, banco e computador criados aqui.`, de `conexão falhou (código …)` ou de `… falhou (SQLSTATE …)`.

**4. A espera de 5 s e a folga de 60 s** são escolha, e não medida.

- **5 s**, entre apagar e reler, antes de encerrar uma criação. Se o Neon demorar mais para mostrar algo pedido e ainda não visto, a pendência fica: `há criação sem confirmação … rode --limpar`. A cópia da volta no tempo é procurada assim que o comando do CLI volta, sem espera: se ela demorar, aparece `A volta no tempo não deixou a cópia esperada.`
- **60 s** é quanto o `created_at` pode ser anterior ao pedido, anotado pelo relógio da máquina. Se esse relógio estiver mais de um minuto adiantado em relação ao do Neon, toda branch nova é recusada com `nasceu antes do pedido anotado` e não é apagada, como no item 2. Confira antes que o relógio está sincronizado.

## Como foi feito

- macOS 27.2.1, Node 26.13.0, CLI do Neon 9.23.0, Postgres 18.7 no Neon e 18 no contêiner.
- Menor máquina (0,25 CU), branches com prazo, uma de cada vez. Quatro criações, o máximo autorizado: reconhecimento; suítes; repetição de `numeracao` com o sono; sono de novo, para ler o contador. Somado o tempo de vida das quatro, o gasto é de no máximo 0,45 CU-hora, contra o teto de 5. Ao fim de cada uma, a lista tinha só a de produção.
- Papel e banco novos na temporária (`ensaio_pr03`); o banco herdado da produção não recebeu conexão. Senhas só em memória.
- O reconhecimento (permissões, limite de transação e volta no tempo) foi feito por um roteiro de uma passagem, no commit `83553d4`; as mesmas medidas passaram para `prova.ts`.
- **O que foi medido no Neon** saiu da versão do comando anterior à revisão: 97 de 99 testes de banco na primeira passagem, 4 de 5 na repetição de `numeracao`, e as demais medidas deste relatório.
- **As correções posteriores só foram provadas no simulador do CLI, e não no Neon**: sinais tratados antes de criar; criação e cópia registradas antes do pedido; posse só depois de a lista confirmar a resposta; espera e nova leitura antes de dar a criação por encerrada; apagar só o que tem a cara do que foi criado; nome do projeto exigido; `--local` sem CLI e sem gravar sobre prova; no Neon, nunca gravar por cima; endereço em campo privado e erro sem o texto do CLI; e números inexatos recusados.
- `pnpm verificar` não toca o Neon.

## Fontes

- [Planos do Neon](https://neon.com/docs/introduction/plans), [sono](https://neon.com/docs/introduction/scale-to-zero) (19/12/2026), [conexão compartilhada](https://neon.com/docs/connect/connection-pooling) (22/12/2026), [volta no tempo](https://neon.com/docs/guides/branch-restore) (22/12/2026), [papéis](https://neon.com/docs/manage/roles) (22/12/2026), lidos em 25/12/2026.
- Validação: documento de validação do projeto, "Quanto tempo o banco fica acordado".
