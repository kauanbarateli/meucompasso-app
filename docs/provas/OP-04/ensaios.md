# OP-04 · Suporte, incidentes e interruptor por módulo

Ensaio de 27/12/2026 (15:46 UTC), sobre o commit `494a15fee`, com o serviço compilado, Postgres 18 em contêiner e dados sintéticos.

```
node infra/banco/com-base.ts node infra/operacao/ensaio-de-incidentes.ts
```

Aprovado, com todas as conferências.

| Roteiro | Tempo do ensaio | Medida principal |
|---|---|---|
| Módulo desligado e religado | 23,4 s | API recusa em 10,7 s; volta em 10,6 s |
| Site fora do ar | 3,6 s | na volta, a conta entra, cria e apaga uma tarefa |
| Vazamento suspeito | 16,5 s | 18 módulos e 1 conector desligados em 7,0 s; recusa em 2,6 s |
| Cota esgotada | 0,5 s | o site abre com o banco parado; passo de retorno inteiro em 0,5 s |
| Conector revogado | 20,1 s | nenhuma autorização nova sai depois de 9,4 s |
| Cópia atrasada | 0,1 s | com 55 minutos de atraso as gravações pausam e a leitura continua |

Os tempos são os da execução do roteiro, sem o tempo de uma pessoa ler, decidir e digitar. A cota esgotada é imitada com o banco parado: a pausa de um fornecedor não foi ensaiada.

Também passaram, no mesmo dia, 28 testes de `apps/web/tests/interruptores.banco.test.ts` e `packages/cliente/tests/desligamento.test.tsx`: os trabalhos do módulo desligado esperam sem gastar tentativa e rodam quando ele volta, e a tela aberta mostra a frase do serviço.

## Critérios

| Critério | Situação |
|---|---|
| Em menos de um minuto a API e os trabalhos recusam; a tela aberta avisa na próxima consulta | Passou (API 10,7 s no ensaio; trabalhos e tela por teste, sem cronômetro) |
| Com um módulo desligado, o Painel e os outros funcionam | Passou |
| Site fora, vazamento e cota ensaiados com tempo; cópia atrasada e conector revogado | Passou (tabela acima) |
| Site pausado por cota tem passo de retorno testado | Passou com a pausa imitada |
| Nome de quem responde por incidentes e do substituto | Depende do responsável |
