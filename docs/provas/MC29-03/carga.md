# MC29-03 e MC30-02 · Vinte e cinco pessoas ao mesmo tempo

Três situações, que não se somam:

| Onde | O que há |
|---|---|
| Máquina do GitHub | Perfil completo do MC30-02: **ainda sem resultado**. Só a prova curta rodou (27/12/2026, `4c9d16c71`, 7 pessoas): com Google e ClickUp mudos, telas com p95 até 40 ms e os painéis juntos com p95 219 ms; reprovou por um defeito do próprio ensaio, já corrigido |
| Máquina de desenvolvimento | Perfil **parcial** do MC29-03, abaixo |
| Fornecedor real (Neon, hospedagem, Google, ClickUp) | **Não medido** |

## Perfil completo (MC30-02), para a máquina do GitHub

```
pnpm carga:completa
```

Compila o serviço com os simuladores, pelo mesmo comando dos roteiros do ambiente de uso (a compilação de produção continua recusando simulador), roda a prova curta e, se ela passar, a completa. A completa tem 5 minutos de subida, 15 com os fornecedores no ar, 5 com o Google e o ClickUp simulados mudos e, no fim, os 25 painéis reabertos juntos.

| Item | Valor |
|---|---|
| Papéis | 7 no Painel, 4 em tarefas, 3 em notas e hábitos, 3 na Agenda, 3 na busca, 3 em Finanças, 2 no Mac. A v06 cita os papéis e não os números: a divisão é desta carga |
| Volume | 13 contas com 10 mil tarefas e 20 mil lançamentos; 12 com 20 e 30; 40 compromissos por conta |
| Forma do histórico | Tarefas: 90% concluídas nos últimos dois anos, 2% atrasadas, 4% futuras, 4% sem data. Lançamentos espalhados por 24 meses. A validação pede os totais; a forma é desta carga |
| Agenda, busca e Finanças | Semana e bloco do Painel; criar compromisso; busca no produto e tarefa do ClickUp por identificador; ver o mês (quatro consultas juntas), lançar, criar e pagar conta |
| Meta | p95 até 2 s em cada medida, nas duas fases |
| Fora da meta, medido à parte | Consulta feita na hora ao ClickUp e a passagem do agendador. No ar, a consulta tem de trazer a tarefa; mudo, tem de dizer que o ClickUp está indisponível em até 10 s (os 8 s do produto mais 2 s). Qualquer outra resposta reprova |

A carga só vale se alguma chamada ao Google e ao ClickUp ficou sem resposta: a pré-carga anota cada uma, e sem elas o ensaio reprova. O volume entra por SQL; o índice da busca é montado pelo próprio trabalho do produto antes da medida.

Limites do que ela prova: os fornecedores são simulados e mudos de forma total (não há lentidão parcial); o agendador é chamado a cada 15 segundos com o que estava marcado para depois trazido para agora; o app do Mac não é executado; o gerador de carga e o serviço dividem a mesma máquina.

A busca por título no ClickUp **não é medida com o fornecedor**: a montagem não escolhe espaços, e ela responde sem chamar ninguém.

### O agendador com os fornecedores mudos

Medido na prova curta de 27/12 (7 contas): uma passagem leva 330 ms com os fornecedores no ar e 20 s com eles mudos.

Lido no código, e não medido: **a passagem de uma conta atrasa a de outra**. Uma conexão roda um trabalho de cada vez, mas o limite de cinco trabalhos simultâneos é por módulo, para todas as contas juntas, e a fila atende por ordem de horário. Cada chamada muda da Agenda ocupa uma das cinco vagas por até 10 s. Com cinco contas presas, o trabalho do mesmo módulo de uma sexta conta espera, ainda que o fornecedor dela responda. Os 20 s batem com duas levas para 7 contas; com 25 contas mudas seriam cinco, perto de 50 s. Depois de 75 s a passagem não toma trabalho novo, e o resto espera a próxima. Os outros módulos têm as próprias vagas. Fora do ensaio, o trabalho que falha só volta depois de uma espera crescente (de 1 minuto a 6 horas), então a carga, que o chama de novo a cada passagem, é mais dura que o uso.

## Perfil parcial (MC29-03), na máquina de desenvolvimento

Ensaio de 27/12/2026, commit `494a15fee089`. Serviço compilado (compilação de prova: faltam dois textos legais do responsável), um processo, Postgres 18 em contêiner, Node 26.13, numa máquina de 16 GB com outros programas abertos. Só contas sintéticas.

```
node infra/banco/com-base.ts node infra/carga/ensaio.ts --completa
```

### Volume

25 contas, metade com 1 tarefa e metade com 20 no início. Papéis: 10 no Painel, 8 em tarefas, 5 em notas e hábitos, 2 no Mac (cópia e reenvio). Subida de 5 minutos e 15 estáveis, um ciclo por pessoa a cada 5 segundos, extrato de 5.000 linhas no meio e, no fim, os 25 painéis reabertos juntos.

### Resultado

| Medida | Valor |
|---|---|
| Duração | 20,5 min |
| Pedidos | 13.043, nenhum erro |
| Gravações confirmadas | 3.190, todas relidas |
| Painel, primeiro bloco útil (2.301 amostras) | p50 25 ms, p95 60 ms, p99 458 ms |
| Extrato de 5.000 linhas, confirmação | 1,7 s; os outros 20 pedidos no intervalo: p95 98 ms, máximo 173 ms |
| Banco | 18 MB no início, 46 MB no fim |
| Respostas | 229 MB, já descomprimidos |
| Conexões no banco, pico amostrado a cada segundo | 82 de 100 |

O primeiro bloco é o tempo até o HTML trazer o título e uma tarefa da própria conta. Não mede rede, pintura no navegador nem partida fria do fornecedor.

### O defeito que a carga achou

Na primeira rodada o banco recusou conexões (`53300`) e o Painel mostrou "Não foi possível carregar o painel". O pool do executor de trabalhos podia abrir 96 conexões, além das dos pedidos. Passou a 30, com prazo de espera. Depois disso: rodada curta sem erro (pico 85) e a completa acima.

O pico é maior que um conjunto de pools (43). A explicação provável, não verificada, é o processo do Next montar o serviço duas vezes (páginas e rotas).

### Para publicar

Segundo o [Neon](https://neon.com/docs/connect/connection-pooling) (consultado em 27/12/2026), 0,25 CU aceita 112 conexões diretas, quatro delas reservadas, e o endereço com `-pooler` aceita 10.000 clientes. Com duas instâncias quentes em endereço direto, o teto volta a estourar. O serviço deve usar o endereço com `-pooler`; o migrador continua no direto. O serviço atrás do pooler em modo de transação não foi ensaiado.

### Critérios

| Critério | Situação |
|---|---|
| Primeiro bloco útil em até 2 s no percentil 95 | Passou nesta máquina (60 ms). No fornecedor: não medido |
| Nenhuma resposta com dado de outra conta, conferida em todas | Passou |
| Nenhuma gravação confirmada perdida ou duplicada | Passou (3.190 relidas e procuradas nas listas) |
| Relatório com ambiente, volume, versão e consumo | Passou para o consumo local. Consumo nas cotas do fornecedor: depende do ambiente real |
| Repetível por um comando | Passou |

O reenvio ensaiado é a repetição do pedido depois de descartar a resposta, pelos 2 papéis de Mac. Fila de edições feitas sem rede não entra nesta carga; o exercício de restauração cobre os comandos que esperam no Mac.
