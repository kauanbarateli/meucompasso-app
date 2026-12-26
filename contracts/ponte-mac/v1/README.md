# Contrato `ponte-mac/v1`

As mensagens entre a tela do pacote e o app de Mac. É interno do app: o serviço não o conhece. Quem lê: o app em Swift, `packages/cliente` e os testes das duas linguagens.

| Arquivo | Formato |
|---|---|
| `pedido.schema.json` | o que a página manda por `window.webkit.messageHandlers.ponte.postMessage` |
| `resposta.schema.json` | o que volta na promessa do mesmo `postMessage` |
| `respostas-recusadas.json` | respostas que a tela não aceita, como a de uma versão que ela não conhece; as de `tipo` `conta` são as que o app também não manda |
| `casos.json` | pedidos aceitos e recusados, que Swift e TypeScript decidem igual |

## Lista fechada

| `type` | Campos | Resposta |
|---|---|---|
| `consultar` | `name`: nome da consulta, só letras, até 64; `params`: opcional, só o que a lista abaixo tem | `data` ou `error` |
| `enviar` | `operation`: o envelope de `sync/v1`, com todos os campos | `receipt` ou `error` |
| `conta` | nenhum: a página não diz conta nenhuma | `account` ou `error` |

Não há outra mensagem, e o app não manda nada sem pedido. Link externo não é mensagem: a política de navegação o entrega ao navegador do sistema.

## Parâmetros de consulta

| Consulta | Parâmetro | Formato |
|---|---|---|
| `detalheDaTarefa` | `id` | identificador em minúsculas, 36 caracteres |
| `historicoDeLeitura` | `id`, `registro`, `offset` | `id` do livro obrigatório quando há parâmetros, `registro` opcional no mesmo formato de identificador e `offset` opcional com número decimal de até 16 dígitos, sem sinal ou zero à esquerda |
| `listaDeTarefas` | `status` | `open`, `in_progress`, `paused`, `done`, `cancelled` ou `deleted` |

Consulta fora da tabela não leva `params`. Parâmetro desconhecido, `params` vazio ou valor fora do formato são `campo_invalido`, decidido no app. A tabela está em `Ponte.swift` e em `packages/cliente/mac.ts`; consulta nova com parâmetro muda os dois.

## A conta

- `account` é o identificador opaco da conta da sessão em uso: letras, números, `-` e `_`, até 64. Nunca nome, e-mail ou sessão: o que tiver outro formato vira `error` com `sem_resposta`.
- A tela pergunta antes de montar o Painel e fica presa à conta respondida. Se a sessão passar a ser de outra, o pedido dessa tela recebe `sem_sessao` e nada é lido nem gravado na conta nova.
- Sem sessão, o app entra antes de responder. Sem serviço alcançado, a resposta é a falha, e a tela não envia nada enquanto não souber a conta.

## Regras

- **Origem.** Só o quadro principal de `pacote://app` é ouvido. Qualquer outro recebe `origem_recusada`.
- **Limite.** 1.048.576 bytes em UTF-8, contados sobre o que `JSONSerialization` produz (sem escapar a barra), nos dois sentidos. Resposta maior, de sucesso ou de erro, vira `error` com `grande_demais`.
- **Profundidade.** Até 32 níveis.
- **Campos e tipos conferidos um a um.** O WebKit retira função, símbolo, `undefined` e `BigInt` antes de o app receber, e entrega `Map`, `Set` e `Error` como `{}` (PR-01). Conferir se é JSON não percebe o campo que sumiu.
- **Sim ou não não é número.** `observed_version: true` é recusado.

## Recusas

A promessa é rejeitada com uma destas classes, sem o conteúdo da mensagem: `mensagem_invalida`, `grande_demais`, `contrato_desconhecido`, `tipo_desconhecido`, `campo_invalido`, `origem_recusada`. A ordem da conferência é a da lista, com a origem antes de tudo.

## Falhas (`error`)

`code` é `sem_internet` (o app não alcançou o serviço), `sem_resposta`, `grande_demais` ou o código estável do serviço, como `app_desatualizado`. Código desconhecido vale como `sem_resposta`.

## Hora do serviço (`server_time`)

Opcional em toda resposta: a hora do cabeçalho `Date` do serviço, em ISO 8601 UTC. As telas contam o dia e os prazos por ela, e não pelo relógio do Mac. Sem serviço alcançado, o campo não vem.

## `casos.json`

`recusa` nula é pedido aceito. Dois campos montam o que não caberia escrito:

- `bytes`: preencher `operation.changes.title.next` com `x` até o pedido ter esse tamanho;
- `profundidade`: trocar `operation.changes.title.next` por essa quantidade de listas, uma dentro da outra.

## Mudar o formato

Como em `sync/v1`: exemplo publicado não muda nem some, e mudança que o quebra pede `v2`. O app e o pacote saem sempre juntos, então não há versão antiga em circulação.
