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
- No app do Mac a chave não passa pela ponte: vale o padrão dos outros serviços: conectar é nos Ajustes do navegador.

## Prova e limite

`apps/web/tests/conexoes/clickup-chave.banco.test.ts`, `apps/web/tests/acesso-cruzado-clickup-chave.banco.test.ts` e `packages/conectores/tests/clickup-transporte.test.ts`, todos com chaves e respostas sintéticas. Nada foi provado contra o ClickUp de verdade, e a unidade de `X-RateLimit-Reset` não está documentada.
