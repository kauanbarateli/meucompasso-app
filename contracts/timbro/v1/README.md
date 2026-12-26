# Publicação de transcrições v1

Origem: proposta `timbro.openapi.json`, `timbro.v1.schema.json`,
`timbro.v1.example.json` e `timbro-testes.txt` do dossiê Meu Compasso v06.
Os 24 pedidos de [casos.json](casos.json) e o [exemplo](transcricao.exemplo.json)
são sintéticos. Em cada caso, `code: null` indica aceite.

O [OpenAPI](openapi.json) usa `/api` como base. A versão recebe autorização
manual e revisão 1. Calendário bem formado recebe `calendario_indisponivel`
até TB02-06. Revisão posterior e retirada ficam para TB03-01 e TB03-02.

A transcrição admite 4.000.000 bytes de corpo JSON em UTF-8. As falas vêm em
ordem crescente de início (empates preservam a ordem do emissor), podem se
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
