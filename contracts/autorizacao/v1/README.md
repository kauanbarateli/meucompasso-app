# Autorização v1

Como o app de Mac, e depois o Timbro e os agentes, ganham acesso a uma conta: código de uso único e PKCE no navegador do sistema. Lido pelo serviço, pelo app em Swift, pelo simulador dos ensaios e pelos testes.

| Exemplo | O que é |
|---|---|
| `pedido.exemplo.json`, `pedido.mac.exemplo.json` | parâmetros do pedido de autorização, na URL aberta no navegador |
| `retorno.exemplo.json` | parâmetros com que o navegador volta ao app, em `http://127.0.0.1:{porta}/retorno` |
| `troca.exemplo.json` | corpo da troca do código, como formulário, em `/oauth/oauth2/token` |
| `renovacao.exemplo.json` | corpo da renovação, no mesmo endereço |
| `token.exemplo.json`, `token.mac.exemplo.json` | resposta da troca e da renovação |
| `erro.concessao.exemplo.json` | recusa definitiva: a concessão não vale mais |
| `erro.conta_suspensa.exemplo.json` | 403: a conta pediu exclusão e está suspensa |
| `erro.conta_excluida.exemplo.json` | 410: a conta foi excluída |

## Encerrar o próprio aparelho

`POST /oauth/aparelho/encerrar`, com `Authorization: Bearer <acesso>` e sem cookie. O pedido não precisa de corpo, e o que vier nele é ignorado. Aceita somente o Mac e o Timbro e encerra a ligação dona daquele acesso, sem afetar outras ligações ou transcrições. `204`: encerrada, inclusive na repetição com o mesmo acesso válido. `401`: acesso inválido ou vencido, cliente de fora, cookie presente, ou entrada mais nova no mesmo aparelho; nada muda. Com acesso vencido, o Timbro apaga sua credencial local mesmo assim; a pessoa pode encerrar a ligação pela página Dispositivos.

## Regras

- O cliente gera um verificador PKCE e um estado novos a cada tentativa e compara o estado antes de usar o código.
- Endereço fica no histórico do navegador e nos registros de quem hospeda: o pedido e o retorno não levam conta, nome do computador nem identificador de aparelho.
- `installation_id` são 256 bits que o Mac sorteia uma vez e guarda no Keychain. Vai só no corpo da troca do código, nunca na renovação nem em endereço. O serviço não o grava nem o escreve em erro, registro ou diagnóstico, e recusa o valor ausente ou malformado antes de consumir o código.
- O serviço calcula `device_id` = base64url(SHA-256(`aparelho/v1` + LF + conta + LF + `installation_id`)), guarda só o resultado e o devolve com `account` na resposta da troca. A mesma instalação na mesma conta dá o mesmo aparelho; em outra conta, outro. O identificador não é segredo nem prova: o serviço só o procura dentro da conta.
- `invalid_grant` encerra o acesso no cliente sem apagar nada. `conta_excluida` é definitiva: o cliente não insiste e apaga a cópia daquela conta. Com `conta_suspensa`, sem resposta, com erro do serviço ou sem rede, o cliente guarda o que tem.
- Depois da exclusão, o serviço guarda só o resumo dos códigos que já não valem, sem conta, até vencerem (ao menos 30 dias). Um aparelho que volte depois disso, ou depois de uma recuperação de cópia anterior à exclusão, ouve `invalid_grant` e fica com a cópia local.
- As capacidades são consultadas no serviço a cada pedido, nunca aceitas do cliente nem do token.
- Código, tokens, verificadores e `installation_id` não entram em diagnóstico.

Os exemplos usam só valores sintéticos. A resposta da troca segue o provedor OAuth 2.1 da versão fixada.

## Entrar dentro do aplicativo (ADR 0141)

Só o app chama. Todo pedido leva `content-type: application/json` (nos `POST`), `x-app-version` e `x-app-contract`; com `Origin`, `Cookie`, `Authorization` ou `Sec-Fetch-*`, é recusado.

- `GET /api/aplicativo/entrada` → `{ data: { cadastro: "aberto"|"fechado", textos: [{ documento, versao }] } }`
- `POST /api/aplicativo/entrar` `{ email, senha, code_challenge, fuso, aceite?, desafio?: { token, resposta } }`
- `POST /api/aplicativo/criar-conta` `{ nome, email, senha, code_challenge, fuso, aceite, desafio? }`
- 200 dos dois: `{ data: { codigo, conta } }`. A troca é a de sempre, com `redirect_uri=http://127.0.0.1:49152/retorno` (fixo, ninguém ouve).
- `POST /api/aplicativo/recuperar-senha` `{ email, desafio? }` → `{ data: {} }`
- Recusa: `{ error: { code, message, campo?, desafio?, textos? } }`, com `invalido`, `senha_fraca`, `credenciais`, `sem_permissao`, `conta_suspensa`, `email_em_uso`, `aceite`, `versao_antiga`, `limite`, `desafio_necessario`, `cadastro_fechado` ou `indisponivel`.
