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
Versões: A ca75b3e8b2e2 (a atual), B c7d1ebf3d7a0 (coluna nova), C df8cc697ef52 (migração com defeito).

## Publicação da versão A

### A no ensaio

```
✔ alvo (0.0 s)
✔ versão ca75b3e8b2e2 (124.4 s)
✔ verificar (157.5 s)
✔ segredos (1.2 s)
✔ compilar (165.4 s)
  a aplicar: 202612251900_papeis.sql, 202612251901_identidade.sql, 202612251902_conta.sql, 202612251903_comandos.sql, 202612251904_tarefas.sql, 202612252030_diario_por_registro.sql, 202612252101_recibo_partiu_do_visto.sql, 202612252110_autorizacao.sql, 202612252110_trabalhos.sql, 202612252120_capacidades_autorizadas.sql, 202612252130_capacidades_aceitas.sql, 202612252136_prazo_no_banco.sql, 202612252141_situacao_da_tarefa.sql, 202612260003_limpeza_da_identidade.sql, 202612260124_minha_conta.sql
✔ prévia da migração (0.0 s)
✔ o que está no ar (0.0 s)
✔ migrar (0.1 s)
✔ publicar (0.6 s)
✔ conferir a candidata (0.0 s)
✔ promover (0.2 s)
✔ saúde (0.0 s)
✔ aprovar (0.0 s)
ensaio: ca75b3e8b2e2 publicada em 449.6 s
```

PROVADO: a versão A foi publicada no ensaio

### A na produção

```
✔ alvo (0.0 s)
✔ versão ca75b3e8b2e2 (0.0 s)
✔ verificar (353.7 s)
✔ segredos (1.0 s)
✔ compilar (125.8 s)
  a aplicar: 202612251900_papeis.sql, 202612251901_identidade.sql, 202612251902_conta.sql, 202612251903_comandos.sql, 202612251904_tarefas.sql, 202612252030_diario_por_registro.sql, 202612252101_recibo_partiu_do_visto.sql, 202612252110_autorizacao.sql, 202612252110_trabalhos.sql, 202612252120_capacidades_autorizadas.sql, 202612252130_capacidades_aceitas.sql, 202612252136_prazo_no_banco.sql, 202612252141_situacao_da_tarefa.sql, 202612260003_limpeza_da_identidade.sql, 202612260124_minha_conta.sql
✔ prévia da migração (0.0 s)
✔ o que está no ar (0.0 s)
✔ migrar (0.1 s)
✔ publicar (0.3 s)
✔ conferir a candidata (0.0 s)
✔ promover (0.1 s)
✔ saúde (0.0 s)
✔ aprovar (0.0 s)
producao: ca75b3e8b2e2 publicada em 481.1 s
```

PROVADO: a versão A foi publicada na produção
Endereço do ensaio: http://127.0.0.1:64364 (só nesta máquina).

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
producao: retorno para  falhou em 38 ms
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
producao: ca75b3e8b2e2 falhou em 0.0 s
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
PROVADO: primeiro pedido (saúde do banco) respondeu 200 em 2229 ms
PROVADO: primeiro pedido (lista de tarefas de uma pessoa) respondeu 200 em 2270 ms
PROVADO: a saúde sem banco respondeu em 3 ms, e o banco continuou dormindo

## Os passos do workflow, contra a Vercel de mentira
PROVADO: o trabalho ensaio tem o passo que publica

### Trabalho ensaio: node infra/publicacao/publicar.ts --alvo ensaio --confirmar ensaio --hospedagem vercel

```
✔ alvo (0.0 s)
✔ versão c7d1ebf3d7a0 (199.4 s)
✔ verificar (172.0 s)
✔ segredos (0.7 s)
✔ compilar (141.1 s)
  a aplicar: 202701010000_cor_da_tarefa.sql
✔ prévia da migração (0.0 s)
✔ o que está no ar (0.0 s)
✔ migrar (0.0 s)
✔ publicar (2.1 s)
✔ conferir a candidata (0.0 s)
✔ promover (0.2 s)
✔ saúde (0.0 s)
✔ aprovar (0.4 s)
ensaio: c7d1ebf3d7a0 publicada em 515.9 s
```

PROVADO: o passo do trabalho ensaio instalou, conferiu, promoveu e conferiu de novo
PROVADO: o domínio de ensaio atende a versão B
PROVADO: a versão B ficou aprovada no projeto de ensaio
PROVADO: o projeto de ensaio recebeu o banco do serviço, e não o de quem migra
PROVADO: o trabalho producao tem o passo que publica

### Trabalho producao: node infra/publicacao/publicar.ts --alvo producao --confirmar producao --hospedagem vercel

```
✔ alvo (0.0 s)
✔ versão c7d1ebf3d7a0 (0.0 s)
✔ verificar (337.4 s)
✔ segredos (1.2 s)
✔ compilar (870.9 s)
  a aplicar: 202701010000_cor_da_tarefa.sql
✔ prévia da migração (0.0 s)
✔ o que está no ar (0.0 s)
✔ migrar (0.0 s)
✔ publicar (1.9 s)
✔ conferir a candidata (0.0 s)
✔ promover (0.2 s)
✔ saúde (0.1 s)
✔ aprovar (0.2 s)
producao: c7d1ebf3d7a0 publicada em 1212.0 s
```

PROVADO: o passo do trabalho producao instalou, conferiu, promoveu e conferiu de novo
PROVADO: o domínio de producao atende a versão B
PROVADO: a versão B ficou aprovada no projeto de producao
PROVADO: o projeto de producao recebeu o banco do serviço, e não o de quem migra
PROVADO: nenhum segredo foi por argumento ao programa (18 chamadas) nem apareceu na saída
A instalação do programa da hospedagem, que o workflow faz antes, não roda aqui.

Ensaio em parte (preparar, producao, workflow): 2673 s nas etapas.
