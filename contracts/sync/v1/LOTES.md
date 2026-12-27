# `sync/v1`: envio em lote e recebimento

A parte da sincronização no contrato. O envelope do comando, o recibo e a recusa são de outros arquivos desta pasta (`comando`, `recibo`, `erro`) e aqui só são citados, na anotação `x-formato`. A anotação existe porque a verificação compila cada esquema sozinho; o teste `packages/sync/tests/contrato.test.ts` confere o conteúdo contra eles.

| Rota | Pedido | Resposta |
|---|---|---|
| `POST /api/v1/sync/lote` | `lote.schema.json`: comandos na ordem da fila | `lote-resposta.schema.json`: um recibo ou uma recusa por comando, ou a recusa do pedido inteiro |
| `POST /api/v1/sync/recebimento` | `recebimento.schema.json`: mudanças a partir de um cursor | `recebimento-resposta.schema.json`: página de mudanças, cursor vencido ou recusa |

A rota de recebimento serve a cópia de tarefas. A anotação `x-copia` do pedido liga a fonte à consulta que define a capacidade e à visão de dados do servidor. A rota de envio em lote continua prevista no contrato.

## Envio

- `request_id` volta na resposta. Resposta com outro identificador é descartada.
- `epoch` é a época que o cliente conhecia ao montar o lote. Se o servidor já está em outra, recusa o pedido inteiro com `indisponivel`, sem recibo: depois de restaurar, o número de versão pode repetir com outro conteúdo. A resposta que volta com época diferente da que o cliente conhece é descartada.
- Os comandos de um lote são tratados na ordem em que vêm, cada um na sua transação.
- **Criação leva todos os campos** do tipo, com os valores padrão já preenchidos, inclusive os vazios: `criarTarefa` leva `title`, `description` e `due_on`. A cópia mostra o que foi enviado antes de o servidor responder, e por isso o cliente não conta com o padrão de quem recebe. O motor recusa a criação incompleta ao registrar.
- **Limites de partida**, o que vier primeiro: até 100 comandos e até 200 KB no corpo. Um comando sozinho vai até 199 KB; maior que isso, o cliente recusa ao registrar, com aviso. 1 KB são 1024 bytes, medidos sobre o JSON em UTF-8.

## Recusa do pedido inteiro

Vem em `{ "request_id", "error" }`, sem recibo nenhum: nada do lote foi tratado.

| `code` | O que o cliente faz |
|---|---|
| `sem_sessao`, `conta_suspensa`, `conta_excluida`, `app_desatualizado` | Pausa, com a fila intacta |
| `limite` | Corta o lote ao meio e tenta de novo. Com um comando só, espera |
| `invalido` | Corta o lote ao meio até achar o comando que derruba o pedido. Ele vira "precisa de atenção" |
| `indisponivel`, inclusive por época diferente, e qualquer outro | Guarda tudo e tenta mais tarde |

No recebimento valem a primeira e a última linha. `aceite_pendente` também pausa a leitura e preserva a cópia local.

## Recusa de um comando, sem recibo

Vem em `results`, no lugar do recibo. Os outros comandos do lote seguem.

| `code` | O que o cliente faz |
|---|---|
| `operacao_anterior_desconhecida` | Envia a citada em `after` e reenvia este. Se já não a tem, pede conferência à pessoa |
| `invalido` | Vira "precisa de atenção", visível, à espera da pessoa |
| `conflito_de_recibo` | Defeito do cliente: a mesma operação saiu com outro conteúdo |
| `limite` | Fica pendente, e o envio para por esta rodada |
| `modulo_desativado` (escolha da pessoa), `modulo_desligado` (interruptor da operação), `sem_permissao`, `indisponivel` e o que não se conhece | Fica pendente até a rodada seguinte, sem segurar os comandos de outros registros |

## O que segura o quê

| Situação | O que espera | Como a tela sabe |
|---|---|---|
| Recusa de um comando, sem recibo (menos `limite`) | Ele e o que vem depois **no mesmo registro**. Os outros registros saem | Registro em `envio_parado`; o motivo em `recusa`, na pendência |
| `limite`, num comando ou no pedido; recusa do pedido inteiro | Todo o envio | O mesmo, nas pendências do lote recusado, e o código na resposta da sincronização |
| Conflito, correção, atenção, conferência ou rascunho | O que vem depois **no mesmo registro**, até a pessoa escolher | A situação do registro, pelo nome da pendência |
| Sem rede | Todo o envio | Registro em `salvo_neste_aparelho` ou `aguardando_envio` |

O motivo fica anotado até o comando ter um recibo ou a pessoa escolher sobre ele.

**Exceção: exclusão feita numa tela aberta antes da edição.** Ela não cita a edição. Se as duas saem no mesmo lote e a edição é recusada sem recibo, o servidor aplica a exclusão mesmo assim: a recusa só segura o registro a partir do lote seguinte. Quando a edição sai de novo, recebe `nao_encontrado` e vira rascunho, com o texto à vista. Nada se perde.

**Enviar de novo é a mesma operação.** Enquanto não há recibo e nada do que iria mudou, o cliente reenvia com o mesmo `operation_id`. Identificador novo de registro só quando o serviço recusou a criação com `invalido` e a pessoa escolheu enviar como nova.

O identificador só protege enquanto há recibo. O servidor o guarda por 90 dias, e operação entregue há mais que isso, pelo relógio do servidor, não sai de novo: volta para conferência, e a escolha vira uma operação nova sobre o que a pessoa vê.

## Recebimento

- **Cursor.** É opaco para o cliente. Leva a época do diário, a posição de avanço e a cabeça vista quando a página foi lida. O servidor verifica a linha daquela cabeça pelo identificador da operação e pelo horário, ou pela ausência da linha. `null` pede a carga completa.
- **`fields` traz o registro inteiro**, com todos os campos do tipo, e não só os que mudaram. O cliente substitui o registro, não junta.
- **Página.** Até 500 registros e até 700 KB, o que vier primeiro, como limites de partida. Um registro sozinho sempre cabe. Cada registro aparece no máximo uma vez por página, com o estado mais novo. `has_more` diz se há outra.
- **Página atrasada.** A resposta só vale se nenhuma outra página entrou no cliente desde o pedido. Comparar o cursor não basta: o nulo se repete a cada carga completa.
- **Carga completa.** Vem com `snapshot: true`, em páginas. O cliente aplica os registros e as exclusões da página à carga em andamento. Em uma carga de várias páginas, o servidor fecha a fotografia pelo diário desde o ponto de partida, ainda com `snapshot: true`. A última página publica a cópia conferida. A busca seguinte continua pelo diário desse ponto.
- **Cursor vencido.** A cabeça vista ficou à frente do diário, a linha que a representa mudou, houve um buraco na numeração ou a época mudou. O cliente refaz a carga sem tocar nas pendências. Uma cabeça que já estava sem linha continua válida enquanto essa condição e a numeração forem preservadas.
- **Exclusão.** Chega como mudança `delete`, sem campos.

## Época

O UUID da época permite forçar uma carga nova. O servidor também detecta a volta do diário pela cabeça vista, mesmo quando a época é a mesma. O cliente lê a época de toda página. Ao ver uma nova, o que tinha recibo e ainda não aparecia na cópia volta a ser enviado, com a mesma operação, e a exclusão que esperava pede conferência.
