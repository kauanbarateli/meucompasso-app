# Publicação de transcrições v1

O contrato deriva de `timbro.openapi.json`, `timbro.v1.schema.json`,
`timbro.v1.example.json` e `timbro-testes.txt` do dossiê Meu Compasso v06.
Os 24 pedidos de [casos.json](casos.json) e o [exemplo](transcricao.exemplo.json)
são sintéticos. Em cada caso, `code: null` indica aceite.

O [OpenAPI](openapi.json) usa `/api` como base. A autorização é manual. Calendário bem formado recebe `calendario_indisponivel` até TB02-06. A republicação e a retirada estão descritas abaixo.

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
| `calendario_indisponivel` | A regra, a ocorrência ou a instalação não permitem o envio, ou a referência venceu. |

O serviço recusa chaves JSON repetidas com `chave_json_duplicada` (400).
Outras recusas do serviço incluem `chave_invalida` para chave ausente ou fora
do formato, `sessao_diferente` para divergência entre rota e corpo,
`tamanho_excedido` para 413 e `conteudo_diferente` para 409 quando a chave de
uma entrega concluída volta com outro conteúdo ou em outra publicação.
A conferência de tamanho conta os bytes antes de acumular cada trecho, mesmo
quando o pedido chega sem `Content-Length`.

A resposta de sucesso do recebimento mantém `received` enquanto a indexação
aguarda. Só a mesma chave com o mesmo conteúdo é repetição, e devolve o recibo
original. Outra chave com uma revisão já recebida é `revisao_antiga`, mesmo que
o conteúdo seja igual.


O corpo admite até 512 falantes, 36.000 falas, 3.600 lacunas e três marcas
por fala. Uma lista acima do teto recebe 422 com `lista_grande`.

| Status | Código | Motivo |
|---|---|---|
| 409 | `autorizacao_diferente` | O identificador da publicação volta com outra sessão, aviso, revisão, instalação ou troca. |
| 409 | `revisao_antiga` | A revisão não é maior que a atual e a chave não é a de uma entrega concluída. A resposta leva `currentRevision`. |
| 409 | `outro_emissor` | Outra instalação publicou a revisão atual; é preciso confirmar a troca. |
| 409 | `revisao_indisponivel` | A revisão pedida não é a primeira nem a seguinte à atual. A resposta leva `currentRevision` (zero se nada foi recebido), de onde o aplicativo volta a contar depois de uma cópia restaurada. |
| 409 | `drive_indisponivel` | O Drive não tem destino disponível. A resposta orienta como liberar espaço. |
| 410 | `reuniao_retirada` | A reunião foi retirada pelo Timbro ou apagada de vez no Drive. |

## Republicar uma correção

Uma sessão tem várias publicações, uma para cada revisão. A pessoa confere cada prévia e autoriza manualmente outra publicação para o mesmo `sessionId`, com `publicationId` novo. A autorização sem texto não reserva a revisão: só o recebimento a ocupa. O corpo de autorização aceita `revision` inteiro; ausente equivale a 1, para clientes já existentes. Correção informa explicitamente a revisão seguinte. Uma autorização fica vinculada à sessão, revisão, instalação que a pediu e confirmação de troca; repetição idêntica é idempotente, mas reaproveitar seu identificador com outros campos recebe `autorizacao_diferente`. A autorização por calendário continua indisponível.

O PUT de transcrição leva a mesma sessão, publicação e revisão da autorização, além de uma chave de idempotência nova para cada entrega. O [exemplo da revisão 2](transcricao.correcao.exemplo.json) preserva os identificadores de fala quando correspondem à mesma fala e diferencia nome sugerido de confirmado. O recibo contém sessão, publicação, documento, revisão e estado; a revisão seguinte mantém o mesmo `documentId` e endereço. O recebimento substitui o texto e invalida os derivados da revisão anterior na mesma transação; uma referência a fala ausente deve indicar que ela sumiu.

O serviço confere a revisão antes do emissor: revisão menor ou igual à atual recebe `revisao_antiga`, com `currentRevision` (a atual daquela sessão na conta que pede), se não for a repetição de uma entrega já concluída com a mesma chave e o mesmo conteúdo. Essa repetição devolve o recibo original, mesmo depois de revisão mais nova; reutilizar a chave com outro conteúdo recebe `conteudo_diferente`. Não é permitido saltar revisões: uma posterior à seguinte recebe `revisao_indisponivel`.

A instalação é o aparelho pareado. A que publicou por último é o emissor. Outra instalação da mesma conta que solicita a revisão seguinte recebe `outro_emissor`; se a pessoa confirmar a troca, ela faz nova autorização manual para essa revisão com `takeOver: true`. O campo opcional pertence ao corpo da autorização e sua ausência equivale a `false`. A confirmação vale somente para a publicação autorizada; o novo emissor só muda após o recebimento concluído. A ordem de recusas impede que uma revisão antiga seja aceita por `takeOver`. Outra conta não recebe dados da publicação nem dos emissores. O contrato não inclui nomes ou identificadores da outra instalação nas recusas.

## Retirar e enviar de novo

`DELETE /v1/timbro/publications/{publicationId}` retira a reunião inteira daquela publicação: todas as revisões da sessão. Exige a capacidade `transcricoes.retirar`. O texto sai na mesma transação e a resposta é o estado `revoked`; trechos e derivados saem por trabalho em até uma hora. Repetir devolve o mesmo, sem alcançar o que foi enviado depois. Apagar de vez o documento no Drive tem o mesmo efeito. A consulta de qualquer publicação retirada devolve `revoked`: é assim que o Timbro fica sabendo, no próximo contato.

Depois da retirada, autorização e entrega da sessão recebem 410 `reuniao_retirada`, de qualquer instalação, inclusive a repetição de uma chave já aceita. A entrega é definitiva: não se tenta de novo. Só o gesto de enviar de novo traz a reunião de volta: uma autorização manual nova, com `publicationId` novo e [`afterWithdrawal: true`](autorizacao.reenvio.exemplo.json). Ela cria outro documento, a partir da revisão 1, e as correções seguintes dessa sessão também levam o campo. A publicação retirada continua retirada.

Uma autorização registrada antes da retirada não é aceita depois, mesmo com o campo. O campo não diz qual retirada a pessoa viu: um pedido de enviar de novo que ficou sem rede e nunca chegou a ser autorizado passa mesmo que a reunião tenha sido retirada outra vez nesse meio-tempo.

Uma credencial revogada ou uma sessão encerrada durante o envio recebe
401. A capacidade retirada durante o envio recebe 403. O aceite pendente
recebe 403 antes da leitura do corpo.

A consulta `GET /v1/timbro/account` devolve o nome da conta ligada, e-mail mascarado, último recebimento deste cliente e versões do contrato aceitas. A credencial vem do pareamento nativo e é invalidada ao encerrar o aparelho.

O código `conta_suspensa` indica que o cliente deve interromper os envios e manter as pendências até a conta voltar a ficar disponível.

A consulta `GET /v1/timbro/occurrences` exige `transcricoes.ocorrencias` e entrega reuniões em andamento e nas próximas 24 horas apenas de regras ativas. A referência é opaca, vinculada à instalação e expira até trinta dias depois do fim. O cliente usa o título somente para reconhecimento e não o guarda. O serviço confere regra, versão, ocorrência e instalação na autorização e de novo na gravação.
