## Preparo
PROVADO: o comando não mostrou o ENSAIO_SESSAO_SEGREDO
PROVADO: o comando não mostrou o ENSAIO_RECIBO_CHAVE
PROVADO: o comando não mostrou o ENSAIO_CRON_SECRET
PROVADO: o comando não mostrou o ENSAIO_SAUDE_SEGREDO
PROVADO: o comando não mostrou o PRODUCAO_SESSAO_SEGREDO
PROVADO: o comando não mostrou o PRODUCAO_RECIBO_CHAVE
PROVADO: o comando não mostrou o PRODUCAO_CRON_SECRET
PROVADO: o comando não mostrou o PRODUCAO_SAUDE_SEGREDO
Dois contêineres (ensaio e producao), com senhas sorteadas e diferentes.
Versões: A 613d9a17831f (a atual), B b7b681dd65ae (coluna nova), C 3b8b60e94882 (migração com defeito).

## Publicação da versão A

### A no ensaio

```
✔ alvo (0.0 s)
✔ versão 613d9a17831f (21.9 s)
✔ verificar (106.4 s)
✔ segredos (1.0 s)
✔ compilar (4.5 s)
  a aplicar: 202612251900_papeis.sql, 202612251901_identidade.sql, 202612251902_conta.sql, 202612251903_comandos.sql, 202612251904_tarefas.sql, 202612252030_diario_por_registro.sql, 202612252101_recibo_partiu_do_visto.sql, 202612252110_autorizacao.sql, 202612252110_trabalhos.sql, 202612252120_capacidades_autorizadas.sql, 202612252130_capacidades_aceitas.sql, 202612252136_prazo_no_banco.sql, 202612252141_situacao_da_tarefa.sql, 202612260003_limpeza_da_identidade.sql, 202612260124_minha_conta.sql, 202612260415_operacoes_externas.sql
✔ prévia da migração (0.0 s)
✔ o que está no ar (0.0 s)
✔ migrar (0.1 s)
✔ publicar (0.4 s)
✔ conferir a candidata (0.0 s)
✔ promover (0.1 s)
✔ saúde (0.0 s)
✔ aprovar (0.0 s)
ensaio: 613d9a17831f publicada em 134.5 s
```

PROVADO: a versão A foi publicada no ensaio

### A na produção

```
✔ alvo (0.0 s)
✔ versão 613d9a17831f (0.0 s)
✔ verificar (104.7 s)
✔ segredos (0.8 s)
✔ compilar (2.2 s)
  a aplicar: 202612251900_papeis.sql, 202612251901_identidade.sql, 202612251902_conta.sql, 202612251903_comandos.sql, 202612251904_tarefas.sql, 202612252030_diario_por_registro.sql, 202612252101_recibo_partiu_do_visto.sql, 202612252110_autorizacao.sql, 202612252110_trabalhos.sql, 202612252120_capacidades_autorizadas.sql, 202612252130_capacidades_aceitas.sql, 202612252136_prazo_no_banco.sql, 202612252141_situacao_da_tarefa.sql, 202612260003_limpeza_da_identidade.sql, 202612260124_minha_conta.sql, 202612260415_operacoes_externas.sql
✔ prévia da migração (0.0 s)
✔ o que está no ar (0.0 s)
✔ migrar (0.1 s)
✔ publicar (0.3 s)
✔ conferir a candidata (0.0 s)
✔ promover (0.1 s)
✔ saúde (0.0 s)
✔ aprovar (0.0 s)
producao: 613d9a17831f publicada em 108.2 s
```

PROVADO: a versão A foi publicada na produção
Endereço do ensaio: http://127.0.0.1:61096 (só nesta máquina).

## A credencial de um ambiente não abre o outro
PROVADO: a senha do serviço do ensaio não entra na produção (erro 28P01)
PROVADO: a mesma senha do serviço entra no ensaio
PROVADO: a senha de quem migra do ensaio não entra na produção (erro 28P01)
PROVADO: a mesma senha de quem migra entra no ensaio
PROVADO: a senha de administração do ensaio não entra na produção (erro 28P01)
PROVADO: a mesma senha de administração entra no ensaio

## Os comandos de voltar e de consertar, com uma versão só no ar

### Voltar sem versão anterior

```
✖ voltar (0.0 s)
producao: retorno para  falhou em 58 ms
Falhou no passo voltar: Não há versão anterior para voltar.
```

PROVADO: voltar é recusado, sem nada no ar antes desta

### Consertar sem pendência

```
✔ saúde (0.0 s)
producao: pendência resolvida
```

PROVADO: a recusa não deixou pendência, e consertar acha a versão A no ar e saudável

### Comando de produção com as variáveis do ensaio

```
Recusado: alvo producao, impressão não bate em BANCO_MIGRADOR_URL.
```

PROVADO: o comando de produção recusa o endereço do ensaio

### Endereço da produção com a senha do ensaio

```
✖ alvo (0.0 s)
producao: 613d9a17831f falhou em 0.0 s
Falhou no passo alvo: password authentication failed for user "▒"
```

PROVADO: com a senha do ensaio no endereço da produção, nada acontece

### Produção com o segredo de saúde do ensaio

```
Recusado: SAUDE_SEGREDO é um segredo de ensaio.
```

PROVADO: a produção recusa o segredo de saúde do ensaio, antes do primeiro passo

### Produção com um segredo só de espaços

```
Recusado: SAUDE_SEGREDO tem espaço ou quebra de linha nas pontas.
```

PROVADO: a produção recusa um segredo só de espaços, antes do primeiro passo

## Banco dormindo
PROVADO: primeiro pedido (saúde do banco) respondeu 200 em 2222 ms
PROVADO: primeiro pedido (lista de tarefas de uma pessoa) respondeu 200 em 2309 ms
PROVADO: a saúde sem banco respondeu em 10 ms, e o banco continuou dormindo

## Versão B no ensaio, com uma segunda publicação no meio

### B no ensaio

```
✔ alvo (0.0 s)
✔ versão b7b681dd65ae (1.8 s)
✔ verificar (105.5 s)
✔ segredos (0.8 s)
✔ compilar (11.4 s)
  a aplicar: 202701010000_cor_da_tarefa.sql
✔ prévia da migração (0.0 s)
✔ o que está no ar (0.0 s)
✔ compatibilidade com 613d9a17831f (53.8 s)
✔ migrar (0.0 s)
✔ publicar (0.5 s)
✔ conferir a candidata (0.0 s)
✔ promover (0.0 s)
✔ saúde (0.0 s)
✔ aprovar (0.0 s)
ensaio: b7b681dd65ae publicada em 173.9 s
```


### A segunda publicação, pedida durante a primeira

```
✖ alvo (0.0 s)
ensaio: b7b681dd65ae falhou em 0.0 s
Falhou no passo alvo: Recusado: há outra publicação em curso neste banco.
```

PROVADO: a segunda publicação ao mesmo tempo é recusada
PROVADO: B passou no ensaio, com os testes de A rodando no esquema novo

## Queda entre migrar e publicar, na produção

### B na produção, morto ao começar a publicar

```
✔ alvo (0.0 s)
✔ versão b7b681dd65ae (0.0 s)
✔ verificar (106.5 s)
✔ segredos (0.9 s)
✔ compilar (20.4 s)
  a aplicar: 202701010000_cor_da_tarefa.sql
✔ prévia da migração (0.0 s)
✔ o que está no ar (0.0 s)
✔ compatibilidade com 613d9a17831f (55.6 s)
✔ migrar (0.0 s)
```

PROVADO: caiu com a migração aplicada, e a versão A segue respondendo (saúde 200, lista 200)

### O mesmo comando logo depois da queda

```
✔ alvo (0.0 s)
producao: b7b681dd65ae falhou em 0.0 s
Recusado: uma publicação anterior ficou indeterminada (publicar b7b681dd65ae, antes atendia 613d9a17831f). Antes, rode: node infra/publicacao/consertar.ts --alvo <ambiente> --confirmar <ambiente> --hospedagem <local|vercel>
```

PROVADO: a queda deixou pendência, e publicar recusa sem mexer em nada

### Consertar depois da queda

```
✔ saúde (0.0 s)
producao: pendência resolvida
```

PROVADO: consertar prova o que está no ar e libera, sem esperar prazo nenhum

### O mesmo comando de novo

```
✔ alvo (0.0 s)
✔ versão b7b681dd65ae (0.0 s)
✔ verificar (143.7 s)
✔ segredos (0.8 s)
✔ compilar (21.5 s)
  nenhuma migração pendente
✔ prévia da migração (0.0 s)
✔ o que está no ar (0.0 s)
✔ migrar (0.0 s)
✔ publicar (0.3 s)
✔ conferir a candidata (0.0 s)
✔ promover (0.0 s)
✔ saúde (0.0 s)
✔ aprovar (0.0 s)
producao: b7b681dd65ae publicada em 166.5 s
```

PROVADO: repetir o comando termina a publicação sem aplicar a migração de novo
PROVADO: a produção atende a versão B

## O serviço sobe sem a credencial de quem migra
NÃO MEDIDO aqui: o Next troca o nome do processo e o sistema não mostra o ambiente dele. Quem mede é `tests/hospedagem-local.test.ts`, no processo que a mesma hospedagem liga.

## Migração com defeito

### C no ensaio

```
✔ alvo (0.0 s)
✔ versão 3b8b60e94882 (2.3 s)
✔ verificar (113.6 s)
✔ segredos (1.0 s)
✔ compilar (15.0 s)
  a aplicar: 202701020000_posicao_da_tarefa.sql
✔ prévia da migração (0.0 s)
✔ o que está no ar (0.0 s)
✔ compatibilidade com b7b681dd65ae (40.1 s)
✖ migrar (0.0 s)
ensaio: 3b8b60e94882 falhou em 172.1 s
Falhou no passo migrar: 202701020000_posicao_da_tarefa.sql: o banco recusou, com o código 22P02. O arquivo foi desfeito.
```

PROVADO: C parou no passo de migrar do ensaio
PROVADO: a saída não cita o dado em que ela quebrou
PROVADO: o esquema do ensaio ficou igual: o arquivo com defeito não deixou metade

### C na produção

```
✔ alvo (0.1 s)
✖ versão 3b8b60e94882 (0.0 s)
producao: 3b8b60e94882 falhou em 0.2 s
Falhou no passo versão 3b8b60e94882: producao só recebe versão que passou em ensaio.
```

PROVADO: a produção recusa C
PROVADO: o esquema da produção é o mesmo antes e depois (748 linhas comparadas)
PROVADO: a comparação enxerga mudança: a de B aparece nela

## Retorno

### Retorno de B para A

```
✔ voltar (0.4 s)
✔ saúde (0.1 s)
producao: retorno para 613d9a17831f no ar em 538 ms
```

PROVADO: o código antigo responde com o banco no esquema novo; comando inteiro em 805 ms
PROVADO: e grava: criar tarefa respondeu 200

## Segredos na saída
PROVADO: nenhum dos 14 segredos aparece na saída dos comandos nem nos registros dos servidores

## Os passos do workflow, contra a Vercel de mentira
PROVADO: o trabalho ensaio tem o passo que publica

### Trabalho ensaio: node infra/publicacao/publicar.ts --alvo ensaio --confirmar ensaio --hospedagem vercel

```
✔ alvo (0.0 s)
✔ versão b7b681dd65ae (0.0 s)
✔ verificar (280.3 s)
✔ segredos (0.8 s)
✔ compilar (130.0 s)
  nenhuma migração pendente
✔ prévia da migração (0.0 s)
✔ o que está no ar (0.0 s)
✔ migrar (0.0 s)
✔ publicar (1.3 s)
✔ conferir a candidata (0.0 s)
✔ promover (0.1 s)
✔ saúde (0.0 s)
✔ aprovar (0.1 s)
ensaio: b7b681dd65ae publicada em 412.8 s
```

PROVADO: o passo do trabalho ensaio instalou, conferiu, promoveu e conferiu de novo
PROVADO: o domínio de ensaio atende a versão B
PROVADO: a versão B ficou aprovada no projeto de ensaio
PROVADO: o projeto de ensaio recebeu o banco do serviço, e não o de quem migra
PROVADO: o trabalho producao tem o passo que publica

### Trabalho producao: node infra/publicacao/publicar.ts --alvo producao --confirmar producao --hospedagem vercel

```
✔ alvo (0.0 s)
✔ versão b7b681dd65ae (0.0 s)
✔ verificar (190.2 s)
✔ segredos (0.8 s)
✔ compilar (25.3 s)
  nenhuma migração pendente
✔ prévia da migração (0.0 s)
✔ o que está no ar (0.0 s)
✔ migrar (0.0 s)
✔ publicar (1.1 s)
✔ conferir a candidata (0.0 s)
✔ promover (0.1 s)
✔ saúde (0.0 s)
✔ aprovar (0.1 s)
producao: b7b681dd65ae publicada em 217.7 s
```

PROVADO: o passo do trabalho producao instalou, conferiu, promoveu e conferiu de novo
PROVADO: o domínio de producao atende a versão B
PROVADO: a versão B ficou aprovada no projeto de producao
PROVADO: o projeto de producao recebeu o banco do serviço, e não o de quem migra
PROVADO: nenhum segredo foi por argumento ao programa (18 chamadas) nem apareceu na saída
A instalação do programa da hospedagem, que o workflow faz antes, não roda aqui.

Ensaio completo: 1587 s nas etapas.
