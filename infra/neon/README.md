# Neon

Prova de PR-03: as suítes e as medidas em uma branch temporária, criada e apagada pelo próprio comando. Nada daqui roda no `pnpm verificar`, e só este caminho abre um banco que não é local. O relatório está em `docs/provas/PR-03/`.

## Comandos

O id do projeto entra por argumento, e o CLI do Neon precisa estar instalado e com sessão. O que escreve no Neon (rodar e `--limpar`) pede também `--nome-do-projeto`, o nome que o Neon dá àquele id.

| Comando | Faz |
|---|---|
| `node infra/neon/prova.ts --projeto <id> --nome-do-projeto <nome> --parte suites` | cria, roda as suítes e as medidas curtas, volta no tempo, apaga e lista |
| `node infra/neon/prova.ts --projeto <id> --nome-do-projeto <nome> --parte sono` | cria, mede três ciclos de dormir e acordar (uns 25 min, mais o contador), apaga |
| `node infra/neon/prova.ts --projeto <id> --nome-do-projeto <nome> --parte uso --pessoas 10 --dias 7` | uso simulado em tempo real, um tamanho de grupo por vez, até `--teto-cu` (5 CU-h) |
| `node infra/neon/prova.ts --projeto <id> --so-listar` | lista as branches |
| `node infra/neon/prova.ts --projeto <id> --nome-do-projeto <nome> --limpar` | apaga o que o registro de recuperação mostra vivo neste projeto, e lista |
| `node infra/neon/prova.ts --local --parte suites` | ensaio no contêiner desta cópia, sem nada do Neon |
| `node infra/neon/grafico.ts` | projeção de consumo e o gráfico, sem rede |

`--local` não aceita `--projeto`, `--nome-do-projeto`, `--registro`, `--so-listar` nem `--limpar`, e não chama o CLI. Números vazios, zero, negativos, que não são números ou longos demais para serem exatos são recusados antes de preparar.

`--parte` aceita mais de uma na mesma branch (`suites,sono`), e `--so-arquivo <trecho>` repete só um arquivo das suítes. O comando nunca grava por cima: se a pasta de saída já tiver algum JSON que não seja o registro de recuperação, ele recusa antes de chamar o CLI ou de preparar o contêiner, e não há opção de forçar. Cada execução pede uma pasta sem resultado. Sem `--saida`, no Neon a pasta é a do relatório; com `--local`, é uma pasta temporária nova, que ele diz qual é.

`PR03_ESPERA_MS` é só dos testes do comando inteiro: encurta a espera de 5 s que confirma a limpeza. O comando a recusa com `--local` e quando o `neon` do `PATH` não responde a `--version` como o CLI de mentira.

## Portas

| Porta | Promete |
|---|---|
| `cli.ts` | única chamada do CLI do Neon, só com os comandos autorizados |
| `temporaria.ts` | a branch temporária: criar, usar, apagar e recuperar |
| `execucao.ts` | a vida da temporária diante de sinais: trata antes de criar e apaga antes de sair |
| `registro.ts` | o que foi pedido ao Neon e ainda não se viu sumir, preso ao projeto |
| `argumentos.ts` | o que o comando aceita, recusado antes de qualquer ação |
| `papeis.ts` | os papéis das suítes, por SQL, sem a senha em erro |
| `preparo.ts` | o alvo pronto para as suítes: a temporária ou, no ensaio, o contêiner |
| `consumo.ts` | o plano de uso simulado, a conta do tempo acordado e a execução |

## Invariantes

- A origem é a branch que o Neon marca como padrão, a produção, e não recebe mais nada. Nenhum id dela fica escrito no código: contra o `--projeto` errado, o comando exige o nome do projeto e o compara com o do Neon antes de qualquer escrita.
- Antes de cada comando que escreve ou revela senha, valem juntas: o id é de uma branch que esta execução criou, ou está no registro e serve só para apagar; e a lista atual do Neon a mostra do projeto em uso, não padrão, não protegida, com o nome anotado no formato da ferramenta, que a criação pediu, única com esse nome, nascida depois do pedido, e com uma corrente de mães que chega à padrão passando só por nomes pedidos (tanto faz qual, entre a temporária e a cópia, é mãe da outra). Na dúvida, não mexe, mostra o nome e para. `roles create` e `databases create` sem `--branch` agiriam na produção.
- Posse só depois que a lista confirma a resposta: uma branch com aquele id, aquele nome, aquela mãe e nascida depois do pedido. Resposta com `branches` ao lado de `branch` é ambígua.
- Uma criação só sai do registro quando, passada uma espera, uma nova leitura não mostra nada dela e tudo o que foi pedido já foi visto, ou o prazo venceu. Um pedido sem resposta pode fazer efeito depois. Na dúvida ela fica, o comando sai com erro, manda rodar `--limpar` e não cria outra. Se o Neon recusou o pedido e o console mostra que a branch não existe, apagar o arquivo do registro libera (e zera a contagem de criações).
- A criação, e cada cópia da volta no tempo, vai para o registro (projeto, nome único, hora) antes do pedido. A execução que morre deixa o nome; a seguinte, ou `--limpar`, procura por ele e apaga. Pendência de outro projeto, ou de um processo ainda vivo, não é tocada, e nada se cria enquanto houver.
- O registro fica em `node_modules/.cache/pr-03/`, fora do Git, sem senha nem endereço. Apagar `node_modules` o leva junto: a branch some então só no prazo dela.
- Os sinais (`SIGINT`, `SIGTERM`, `SIGHUP`) são tratados antes do pedido de criação. O Vitest das suítes não fica com o tratamento dele, que encerraria o processo no meio da limpeza.
- Do banco herdado nada se lê: o endereço é sempre do papel e do banco criados na temporária, e nunca de `neondb_owner`.
- Senha só em memória. Endereço e senha ficam em campo privado, sem getter; o erro do CLI leva só o código de saída e o do `pg`, só o código, nunca o texto que eles escreveram. A tela e os arquivos ainda passam por `saida.ts`. O id do projeto só vai para o registro de recuperação.
- Uma temporária de cada vez, na menor máquina, com prazo, e no máximo quatro criações por projeto.

Testar: `pnpm vitest run infra/neon` (simulador do CLI, sem rede). Os testes do comando inteiro põem um `neon` de mentira no `PATH` e um `HOME` vazio.
