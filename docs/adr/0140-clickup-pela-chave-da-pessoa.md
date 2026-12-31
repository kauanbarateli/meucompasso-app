# 0140 · ClickUp pela chave pessoal de cada um

27/12/2026. Decisão para CLICKUP-POR-CHAVE.

## Problema

O conector falava com a API do ClickUp só pelo simulador: no uso real ninguém conseguia conectar.

## Decisão

Cada pessoa cola em Ajustes a chave pessoal dela (`pk_…`), e o serviço a usa no cabeçalho `Authorization`. É a escolha do responsável para agora. A documentação do ClickUp pede OAuth para aplicativos usados por outras pessoas; um provedor por autorização continua possível sem refazer a tela, que decide pelo campo `entrada` da consulta de contas, e não pelo nome do serviço.

O provedor real existe em produção e no uso local, sempre que houver `CONEXOES_CHAVES`, sem credencial nossa. Em desenvolvimento e nos testes responde o simulador, que também aceita chave sintética.

## Ameaças, proteção e limite

| Ameaça | Proteção | Limite |
|---|---|---|
| A chave vazar por registro, erro, recibo, fila ou exportação | Ela entra num único pedido próprio (`POST /api/conexoes/clickup/chave`), fora dos comandos; é cifrada no mesmo cofre de segredos; não se grava resumo dela; o formato é conferido antes de ir a um cabeçalho; respostas e registros levam só códigos | Quem tem o banco **e** `CONEXOES_CHAVES` decifra. A chave vale no ClickUp para tudo o que a pessoa pode, e não só para as permissões escolhidas aqui, que são conferidas pelo nosso serviço |
| Ela ir a outro endereço | O transporte só aceita `https://api.clickup.com`, não segue redireção, tem prazo e teto de resposta | — |
| Adivinhação de chaves usando o nosso serviço | Dez tentativas por conta a cada dez minutos, contadas antes da chamada | Divide o contador com os inícios de autorização da conta |
| Uma pessoa gastar toda a cota da própria chave | No máximo 90 chamadas por minuto por chave; o 429 vira espera (`Retry-After`, ou `X-RateLimit-Reset` em segundos ou milissegundos, entre 5 e 300 segundos) | A contagem fica na memória de cada processo: com vários, a soma pode passar, e o ClickUp responde 429 |
| Uma conta do produto alcançar a outra | A conexão é por titular; a mesma chave em duas contas cria duas conexões sem nada em comum | — |

## Comportamento

- A chave entra no cofre pelo mesmo `destinarCredencial` das outras credenciais, com destino "em uso", e a guarda de `destino.test.ts` passa a listar essa chamada. A chave trocada é substituída no lugar, sem fila de revogação: não há o que revogar, e guardá-la só a faria durar mais. Um provedor que um dia aceite autorização **e** chave terá de dar destino à credencial de autorização que a chave substituir.
- Uma identidade do ClickUp tem uma conexão por titular. Trocar a chave da mesma conta mantém espaços e listas escolhidos. Ao reconectar, chave de outra pessoa é recusada (`outra_conta`). Há no máximo três contas, como no Google.
- Desconectar apaga a chave e a conexão na hora, sem o estado "Desconectando": **o ClickUp não oferece revogação**. A chave segue válida lá até a pessoa gerar outra, e a tela precisa dizer isso.
- Sem endereço público não há avisos do ClickUp: a conferência periódica passa a valer sem eles, e o "Atualizar agora" continua.
- No app do Mac a chave também é colada no próprio app, por canal privado da ponte ([ADR 0145](0145-chave-do-clickup-dentro-do-aplicativo.md)).

## Carga real

- A especificação oficial não traz `last_page` na busca de tarefas do espaço de trabalho: sem o campo, a última página é a que veio com menos de 100, contadas antes do filtro. Também não marca como obrigatórios o `required` dos campos personalizados, a situação da tarefa nem as situações da lista; a falta de cada um é aceita.
- Como a lista de campos pode não dizer quais são obrigatórios, a criação de tarefa vai com `check_required_custom_fields: true` e o ClickUp cobra.
- A chave trocada no meio da busca de espaços faz a busca recomeçar com a nova.
- A busca de espaços lê um espaço por execução e guarda o que falta (`clickup_discoveries.progress`). O limite do ClickUp adia sem recomeçar, e o que já veio aparece na tela. Uma falha que não seja limite repete o pedaço; se a fila desistir, o que veio fica e a tela diz que a busca parou no meio.
- 401 num espaço, com `/user` respondendo, não derruba a conexão: o espaço fica marcado sem acesso (`clickup_catalog.no_access`). Só o 401 ao conferir é chave recusada; o 403 tem frase própria.
- A busca por texto ainda trata o 401 de um trecho como pedido de reconexão na resposta, sem mudar a conexão.

## Prova e limite

`apps/web/tests/conexoes/clickup-chave.banco.test.ts`, `apps/web/tests/acesso-cruzado-clickup-chave.banco.test.ts` e `packages/conectores/tests/clickup-transporte.test.ts`, todos com chaves e respostas sintéticas. Nada foi provado contra o ClickUp de verdade. Só ele confirma: a unidade de `X-RateLimit-Reset`; se a busca de tarefas manda `last_page`; a forma de `space` na tarefa; se `/user` traz `id` (sem ele não há conexão); se um espaço fora do alcance responde 401 ou 403; e o tamanho real das páginas.
