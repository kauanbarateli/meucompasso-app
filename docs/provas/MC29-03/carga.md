# MC29-03 · Vinte e cinco pessoas ao mesmo tempo

Ensaio de 27/12/2026, commit `494a15fee089`. Serviço compilado (compilação de prova: faltam dois textos legais do responsável), um processo, Postgres 18 em contêiner, Node 26.13, numa máquina de 16 GB com outros programas abertos. Só contas sintéticas.

```
node infra/banco/com-base.ts node infra/carga/ensaio.ts --completa
```

## Volume

25 contas, metade com 1 tarefa e metade com 20 no início. Papéis: 10 no Painel, 8 em tarefas, 5 em notas e hábitos, 2 no Mac (cópia e reenvio). Subida de 5 minutos e 15 estáveis, um ciclo por pessoa a cada 5 segundos, extrato de 5.000 linhas no meio e, no fim, os 25 painéis reabertos juntos.

## Resultado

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

## O defeito que a carga achou

Na primeira rodada o banco recusou conexões (`53300`) e o Painel mostrou "Não foi possível carregar o painel". O pool do executor de trabalhos podia abrir 96 conexões, além das dos pedidos. Passou a 30, com prazo de espera. Depois disso: rodada curta sem erro (pico 85) e a completa acima.

O pico é maior que um conjunto de pools (43). A explicação provável, não verificada, é o processo do Next montar o serviço duas vezes (páginas e rotas).

## Para publicar

Segundo o [Neon](https://neon.com/docs/connect/connection-pooling) (consultado em 27/12/2026), 0,25 CU aceita 112 conexões diretas, quatro delas reservadas, e o endereço com `-pooler` aceita 10.000 clientes. Com duas instâncias quentes em endereço direto, o teto volta a estourar. O serviço deve usar o endereço com `-pooler`; o migrador continua no direto. O serviço atrás do pooler em modo de transação não foi ensaiado.

## Critérios

| Critério | Situação |
|---|---|
| Primeiro bloco útil em até 2 s no percentil 95 | Passou nesta máquina (60 ms). No fornecedor: não medido |
| Nenhuma resposta com dado de outra conta, conferida em todas | Passou |
| Nenhuma gravação confirmada perdida ou duplicada | Passou (3.190 relidas e procuradas nas listas) |
| Relatório com ambiente, volume, versão e consumo | Passou para o consumo local. Consumo nas cotas do fornecedor: depende do ambiente real |
| Repetível por um comando | Passou |

O reenvio ensaiado é a repetição do pedido depois de descartar a resposta, pelos 2 papéis de Mac. Fila de edições feitas sem rede não entra nesta carga; o exercício de restauração cobre os comandos que esperam no Mac.
