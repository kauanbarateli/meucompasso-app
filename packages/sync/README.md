# `@app/sync`

A sincronização entre a cópia local e o servidor. Os dois lados em memória sustentam as provas sob falhas. O armazenamento SQLite fica no Mac e a rota de recebimento em `packages/servidor` serve a cópia de tarefas e hábitos.

## Promete

- Um comando sai da fila só com recibo ou quando a pessoa desfaz uma mudança ainda não enviada e sem dependentes. Repetir o envio não repete o efeito.
- Nada escrito pela pessoa some sem escolha dela: conflito, recusa, comando parado e registro excluído ficam na fila, à espera.
- A versão do registro e o valor visto decidem a concorrência. O relógio do aparelho não decide quem vence.
- Nada é gravado por cima do que a pessoa não viu. "Visto" é o que a tela mostrava quando ela decidiu, e não o que a cópia tem na hora de gravar. Exclusão com mudança alheia escondida vira conflito.
- Um pedido da pessoa não vira duas coisas, e o que ela digitou fica à vista: no servidor, na fila, em conflito ou em rascunho.
- Página atrasada não entra, e motor encerrado não grava nem envia mais.
- Depois de restaurar o servidor, o que tinha recibo e a cópia ainda não mostrava é enviado de novo, com a mesma operação. O que o aparelho já tinha visto na cópia antes de saber da restauração se perde com ela.
- Registro que existe sem linha (`semRegistro`, no catálogo) é editado como os outros: a edição vai para a fila, e não vira rascunho.
- A fila de um registro é uma cadeia só: a edição feita numa tela antiga entra no fim dela, e o que vem depois não pula o que ficou no meio.
- A exceção é o comando `porCampo` do catálogo, em que os campos são independentes (os dias de um hábito): há uma cadeia por campo, o que para em um não segura os outros, e `resolver` recebe em `operacao` qual delas a pessoa escolheu.
- Exclusão apoiada numa mudança de antes de uma restauração pede conferência, mesmo feita depois: o número de versão pode ter repetido com outro conteúdo.
- Operação que já foi ao servidor há mais de 90 dias, quando o recibo pode ter sido apagado, não sai de novo. Vira conferência, e a escolha cria uma operação nova: se o efeito já está lá, nada é enviado.
- Comando parado além de 60 dias não sai sozinho. O prazo conta também desde o último contato com o servidor antes de o comando nascer: atrasar o relógio não o solta, e quem passou muito tempo sem rede pode ser chamado a conferir antes.
- Depois de restaurar o servidor, exclusão pendente pede conferência, porque o número de versão pode repetir.
- Uma conta não lê nem envia o que é de outra.
- Valores compostos seguem o JSON do contrato do comando: números não finitos, datas, campos indefinidos e vetores incompletos são recusados antes de gravar. A forma do envelope continua a mesma na fila e no envio.
- Ao refazer uma fila sobre um registro existente, cada ação conserva seu comando. Edições do mesmo comando se juntam; comandos diferentes conservam a sequência quando mudam o mesmo campo. Um campo que já tem o valor final no serviço não é reenviado, salvo acompanhante exigido pelo contrato.
- "Enviar" manda só os campos que a pessoa escreveu no que está preso, ou corrigiu agora. Campo em branco no formulário de criação não apaga o que o servidor ganhou depois. Ao refazer uma criação recusada, ela leva o último valor dos campos do catálogo; ações posteriores levam apenas os outros campos e saem ligadas aos recibos novos.
- O que o servidor confirmou continua na tela até uma leitura que o traga: nem escolha nem página pedida antes do recibo o tiram.

**Limite aceito.** Texto da própria pessoa que estava na fila, e que o formulário antigo não mostrava, some quando ela manda enviar: vale o último que ela escreveu em cada campo.

## Portas

| Porta | Contém |
|---|---|
| `motor.ts` | o motor do cliente e as portas de armazém e transporte |
| `ciclo.ts` | disparos do motor na abertura, na gravação, no foco e na reconexão |
| `protocolo.ts` | o que trafega em `sync/v1`, o catálogo de comandos e os limites |
| `servidor.ts` | a lógica do servidor em memória: recibos, diário, época, retenção e tetos |
| `memoria.ts` | armazém e transporte em memória |
| `area.ts` | o que uma área escreve para gravar no aparelho: consultas, comandos e a entidade |

Sem mudanças locais, uma rodada em dia espera no máximo uma hora, inclusive com o app aberto. No Mac, o ciclo passivo usa uma janela comum por hora, com deslocamento estável de até três minutos escolhido no aparelho; a hora comum usa a última correção recebida do serviço. Uma mudança local, a abertura, o foco e a reconexão pedem rodada sem esperar. Alterações feitas em outro aparelho podem demorar até uma hora para aparecer se não houver outro sinal. Com gravação pendente em primeiro plano, o ciclo tenta em cinco minutos, salvo indisponibilidade. O aceite pendente pausa a fila inteira até a casca pedir a retomada.

## O que a tela tem de fazer

- **Guardar o que mostrou.** `registrar` (editar e excluir) recebe em `visto` o registro da `visao` que a tela exibiu; `resolver` (enviar) recebe o `atual` que o cartão exibiu. Sem isso o motor recusa. Se o registro mudou por fora de um jeito que invalida o que a tela mostra, `resolver` pede para conferir de novo.
- **Criar com todos os campos**, com os padrões preenchidos.
- **Avisar antes de descartar.** `descartar` leva tudo o que está preso naquele registro e o que se apoia nisso: descartar um conflito de título leva junto a descrição escrita depois. A tela mostra o que vai sair. O que o servidor já confirmou fica.
- **Dizer que há envio parado, e por quê.** Registro em `envio_parado` tem, na pendência, a `recusa` do servidor. O que segura o quê está em `LOTES.md`.
- **Mostrar o rascunho.** Uma correção mandada para um registro que já não existe, ou que a própria fila vai excluir, fica em `rascunho`.
- **Trocar de motor.** Ao sair da conta ou trocar de sessão, chamar `encerrar()` no motor antigo.
- **Texto grande.** `registrar` recusa o comando que não cabe em um envio, com o aviso para encurtar.

## Invariantes para quem implementar as portas

- **Armazém.** Um por titular. A transação grava tudo ou nada: é o que faz a página e o cursor andarem juntos. Guarda a pendência inteira, com a época do recibo e a recusa.
- **Transporte.** Preso a uma sessão. Trocar de sessão é criar outro transporte e outro motor.
- **Identificadores** vão em minúsculas. O motor converte o que o app passa em `registrar` e `resolver`, e devolve sempre em minúsculas: compare assim.
- **Pedido sem resposta** precisa vencer em minutos. O motor conta a idade de um comando até montar o lote.
- **Exclusão com `after`.** O servidor compara só com a versão que a operação anterior produziu, e só se ela não juntou mudança não vista. A `observed_version` não conta nesse caso.
- **Servidor.** Identificador usado não volta, nem o de registro excluído. Recusa o lote de outra época. Manda o registro inteiro em cada mudança.
- **Enviar de novo** é a mesma operação, com o mesmo identificador. O registro só ganha identificador novo na escolha `enviar_como_nova`, oferecida quando o serviço recusou aquele. A tela não pode contar que ele se mantém nesse caso.

## Estados de uma pendência

`pendente` → `recebido` (some quando a cópia mostra o efeito). Os demais esperam `resolver`: `conflito`, `corrigir` (a regra recusou, com recibo), `atencao` (o serviço recusou sem recibo, como `invalido`), `conferir` (parada, ou apoiada no que o servidor não tem), `rascunho` (o registro não existe mais) e `defeito` (a mesma operação com outro conteúdo). Comando recusado por módulo desativado, permissão ou indisponibilidade continua `pendente`, com a recusa, e não segura os outros registros.

## Declarar uma consulta disponível sem internet

`contracts/sync/v1/consultas-locais.json` aponta o nome da consulta para o seu módulo.
A porta `local.ts` exporta uma função com esse nome e usa a mesma montagem que a consulta no
servidor. `pnpm fronteiras` recusa a declaração quando a leitura falta.

## Testar

```sh
pnpm vitest run packages/sync                      # inclui uma bateria reduzida
pnpm --filter @app/sync bateria                    # dez mil sequências de 120 passos
pnpm --filter @app/sync bateria -- --sequencias 2000 --inicio 2001          # um lote
pnpm --filter @app/sync bateria -- --inicio 500001 --passos 400             # sequências longas
pnpm --filter @app/sync bateria -- --inicio 42 --sequencias 1               # reproduz uma semente
```
