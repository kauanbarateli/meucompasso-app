# Contrato `sync/v1`

O envelope que toda escrita usa e o que o serviço devolve. Quem lê: `packages/servidor`, `packages/sync` e testes.

| Arquivo | Formato |
|---|---|
| `comando.schema.json` | envelope enviado em `POST /api/v1/comandos` |
| `recibo.schema.json` | recibo, que vem em `{ "request_id", "receipt" }` |
| `erro.schema.json` | recusa sem recibo, em `{ "request_id", "error" }` |

- Identificadores são UUID **em minúsculas**. O `UUID` do Swift sai em maiúsculas: converta antes de enviar.
- Titular, cliente e canal não fazem parte do envelope. Saem da sessão, e o envelope que trouxer qualquer um deles é recusado.
- **Com recibo, a resposta é definitiva.** Repetir a mesma operação devolve o mesmo recibo.
- **Sem recibo, nada aconteceu.** O mesmo comando pode ser enviado de novo.
- `code` do recibo é nulo quando aplicado e no conflito por campo.
- `operacao_anterior_sem_efeito`: a operação citada em `after` virou conflito ou foi recusada. Esta não é aplicada e espera a escolha da pessoa.
- `ainda_pode_concluir`: `rejected` de `reproporOperacao` enquanto o provedor ainda pode concluir a ação que saiu. A mensagem diz a partir de que hora dá, quando há hora, e a consulta `detalheDaOperacao` a traz em `repropose_from`.
- `operacao_anterior_sem_efeito` traz `last_change` quando o registro existe, como qualquer conflito.
- `conflicts[].current` falta quando o campo é sigiloso.
- **Identificador usado não volta.** `criar` com um `entity_id` que o titular já usou naquele tipo, mesmo que excluído, dá recibo `rejected` com `invalido`. Desfazer uma exclusão será um comando próprio, com a versão continuando de onde parou.
- `after` cita uma operação sobre **o mesmo registro**, tipo e identificador; sobre outro, a resposta é `invalido`. O `client_id` pode ter mudado entre as duas: depois de entrar de novo, o Mac envia as pendências antigas normalmente.
- Número que não cabe em um número de ponto flutuante, como `1e999`, é recusado com `invalido`, sem recibo.

## Recebimento e tipos

`recebimento.schema.json` é o pedido de `POST /api/v1/sync/recebimento`. `types` diz o que a cópia sabe guardar, como `tarefa` e `habito`; sem ele vão só tarefas, e o tipo desconhecido é ignorado. O tipo que o acesso não pode ler fica de fora, sem recusar o resto. O cursor vale para os tipos com que nasceu: com outros, a resposta é `cursor_expired`, e o cliente carrega tudo de novo ([ADR 0081](../../../docs/adr/0081-tipos-da-copia-no-mac.md)).

## `after` que o servidor não conhece

A operação citada ainda não chegou, a primeira tentativa se perdeu, ou ela é de outro titular. Nos três casos a resposta é a mesma, `operacao_anterior_desconhecida`, **sem recibo**: recibo é definitivo, e a edição se perderia quando a primeira chegasse.

O cliente guarda este comando sem mudar nada, envia primeiro a operação citada e depois reenvia este, com o mesmo `operation_id`. Se ele já não tiver a operação citada, mostra a mudança à pessoa, e a escolha vira um comando novo, sem `after`.

## Cliente que atualiza devagar

Mac e Timbro são instalados e mudam em outro ritmo. **O serviço pode ganhar código ou campo novo dentro de `sync/v1`, e o cliente precisa tolerar o que não conhece:**

- campo desconhecido no recibo ou na recusa é ignorado;
- código desconhecido com recibo é definitivo: o cliente mostra à pessoa;
- código desconhecido sem recibo vale como `indisponivel`: guarda o comando e tenta de novo, com espera crescente.

Os esquemas fechados (`additionalProperties: false` e listas de valores) servem para conferir o que o serviço manda hoje. **O cliente não os usa para recusar resposta.** No sentido contrário, o serviço recusa envelope com campo que não conhece: campo novo no envelope precisa ser opcional e aceito pelo serviço antes que algum cliente o envie.

## Mudar o formato

Exemplo publicado não muda e não some: ele está em `contracts/publicado.json`, e a verificação compara. Mudança que quebra um exemplo publicado pede pasta de versão nova. Exemplo novo entra no registro na mesma mudança.
