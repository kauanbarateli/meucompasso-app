# Publicação de transcrições v1

O contrato deriva de `timbro.openapi.json`, `timbro.v1.schema.json`,
`timbro.v1.example.json` e `timbro-testes.txt` do dossiê Meu Compasso v06.
Os 24 pedidos de [casos.json](casos.json) e o [exemplo](transcricao.exemplo.json)
são sintéticos. Em cada caso, `code: null` indica aceite.

O [OpenAPI](openapi.json) usa `/api` como base. A versão recebe autorização
manual e revisão 1. Calendário bem formado recebe `calendario_indisponivel`
até TB02-06. Revisão posterior e retirada ficam para TB03-01 e TB03-02.

A transcrição admite 4.000.000 bytes de corpo JSON em UTF-8. A amostra
sintética de quatro horas (14.400.000 ms de reunião), com 3.600 falas,
ocupa 736.436 bytes nesse formato. Em uma execução com Postgres local, o
serviço devolveu o recibo em 61 ms.

As falas vêm em ordem crescente de início (empates preservam a ordem do emissor), podem se
sobrepor e precisam citar falantes declarados. Lacunas vêm na ordem de
início e podem ter duração zero. Os tempos se referem à duração declarada.

| Código | Motivo |
|---|---|
| `campo_desconhecido` | Há campo fora da lista permitida. |
| `mensagem_invalida` | A forma ou um valor do pedido é inválido. |
| `falante_duplicado` | Um identificador de falante aparece mais de uma vez. |
| `falante_inexistente` | A fala cita um falante que não foi declarado. |
| `fala_duplicada` | Um identificador de fala aparece mais de uma vez. |
| `tempo_invertido` | O fim de uma fala antecede seu início. |
| `fora_da_duracao` | Uma fala passa do fim da reunião. |
| `ordem_invalida` | O início de uma fala antecede o início da anterior. |
| `lacuna_invalida` | Uma lacuna está invertida, fora da duração ou fora de ordem. |
| `calendario_indisponivel` | A autorização por calendário aguarda TB02-06. |

O serviço recusa chaves JSON repetidas com `chave_json_duplicada` (400).
Outras recusas do serviço incluem `chave_invalida` para chave ausente ou fora
do formato, `sessao_diferente` para divergência entre rota e corpo,
`tamanho_excedido` para 413 e `conteudo_diferente` para 409 por divergência
de conteúdo na mesma revisão ou reuso da chave para outra publicação.
A conferência de tamanho conta os bytes antes de acumular cada trecho, mesmo
quando o pedido chega sem `Content-Length`.

A resposta de sucesso do recebimento mantém `received` enquanto a indexação
aguarda. O identificador do documento é o mesmo quando a instalação repete a
operação com outra chave e o mesmo conteúdo.


O corpo admite até 512 falantes, 36.000 falas, 3.600 lacunas e três marcas
por fala. Uma lista acima do teto recebe 422 com `lista_grande`.

| Status | Código | Motivo |
|---|---|---|
| 409 | `sessao_ja_autorizada` | Este cliente já autorizou a sessão com outro identificador de publicação. |
| 409 | `autorizacao_diferente` | A autorização repetida tem outra sessão ou versão do aviso. |
| 409 | `revisao_indisponivel` | O serviço recebe a primeira revisão. |
| 409 | `drive_indisponivel` | O Drive não tem destino disponível. A resposta orienta como liberar espaço. |
| 410 | `publicacao_retirada` | A cópia foi excluída definitivamente. |

Outro cliente da mesma conta recebe 404 ao tentar autorizar uma sessão
já vinculada. Cada sessão tem um único emissor, e a recusa preserva
os metadados do cliente que já autorizou.

Uma credencial revogada ou uma sessão encerrada durante o envio recebe
401. A capacidade retirada durante o envio recebe 403. O aceite pendente
recebe 403 antes da leitura do corpo.

A consulta `GET /v1/timbro/account` devolve o nome da conta ligada, e-mail mascarado, último recebimento deste cliente e versões do contrato aceitas. A credencial vem do pareamento nativo e é invalidada ao encerrar o aparelho.

O código `conta_suspensa` indica que o cliente deve interromper os envios e manter as pendências até a conta voltar a ficar disponível.
