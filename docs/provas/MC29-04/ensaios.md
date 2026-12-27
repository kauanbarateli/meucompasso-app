# MC29-04 · Restaurar banco e arquivos juntos

Ensaio de 27/12/2026, sobre `junta/leva-421` mais os consertos desta rodada. Tudo com dados sintéticos, Postgres 18 em contêiner e armazenamento simulado, numa máquina de 16 GB com outros programas abertos.

## Exercício completo

```
node infra/recuperacao/exercicio.ts --alvo recuperacao-ensaio
```

3.000 tarefas na origem. 70 s do começo ao fim, com os contêineres. Os dois cenários passaram.

| Cenário | Conferências | Idade do ponto | Da falha até atender | Banco | Liberação |
|---|---|---|---|---|---|
| Erro de operação | 21 de 21 | 40 min | 6,3 s | 0,6 s | 0,1 s |
| Perda total | 22 de 22 | 60 min | 10,4 s | 1,7 s | 0,2 s |

Voltaram iguais os 22 módulos registrados, os 2 arquivos da lista de versões, as 3 migrações do extrato (com as duas regras validadas) e os 2 lotes com as mesmas contagens. As 2 exclusões posteriores à cópia foram repostas. Os 3 comandos que esperavam no Mac foram aplicados, cada um uma vez.

A idade do ponto vem do relógio simulado do exercício. Ele prova que a restauração aceita o ponto e informa a idade, não a frequência da cópia em operação.

O Mac do exercício é o motor de sincronização sobre um armazenamento de teste, não o aplicativo instalado.

## Restauração de um acervo existente

```
node infra/recuperacao/preparar-acervo.ts --alvo recuperacao-ensaio --pasta <pasta vazia> --chave <arquivo novo>
node infra/recuperacao/restaurar.ts --alvo recuperacao-ensaio --acervo <pasta> --chave <arquivo> --origem <identidade>
```

Conferido em 2,6 s (ambiente 1,5 s, banco 1,0 s, liberação 0,1 s), com o ponto a 1 minuto. 2 arquivos repostos, nenhum faltando. O acervo não tinha exclusão nem transcrição: esses casos são do exercício.

## O que mudou no exercício

A conferência reprovava só `activity_private.useful_activity`. Ao repor uma exclusão, o banco publica a série de atividade para todas as contas e apura recibos que já estavam no ponto. A tabela é uma projeção desses recibos. Ela saiu da comparação por igualdade e ganhou conferência própria: nada do ponto pode sumir, e cada linha nova tem de vir de um recibo da mesma conta.

## Critérios

| Critério | Situação |
|---|---|
| Ponto com no máximo 60 minutos, banco e arquivos | Passou no exercício (40 e 60 min, relógio simulado). No serviço real, depende da rotina de cópia: não medido |
| Conta excluída depois da cópia continua ausente | Passou |
| Nenhum arquivo esperado falta, pela lista de versões | Passou (2 de 2) |
| Pessoas entram de novo e o Mac refaz a cópia sem perder pendências | Passou no exercício; aplicativo instalado não ensaiado |
| Tempo até voltar registrado, com data para repetir | Passou (tabela acima). Repetir até 27/03/2027 |
| Exercício no ambiente real de ensaio | Depende do responsável: exige o ambiente fora desta máquina |
