# Ambientes

Parâmetros de cada ambiente publicado, sem segredo. **Os valores de hoje são inventados**: nenhum
serviço de fora existe ainda, e o comando de publicar recusa qualquer endereço de verdade.

| Campo | O que é |
|---|---|
| `nome` | o que se escreve em `--alvo` e `--confirmar` |
| `origem` | endereço do aplicativo, que vira `APP_ORIGEM` |
| `remetente` | endereço de quem envia os e-mails da conta, que vira `EMAIL_REMETENTE` |
| `regiao` | região do banco e das funções |
| `projetoNaVercel` | identificador do projeto, que não é segredo. Dois ambientes não dividem um |
| `impressaoDoBanco` | resumo de servidor, porta e base. `null` enquanto o banco não existe |
| `impressoesDosSegredos` | um resumo por segredo sorteado. `null` enquanto não foram sorteados |
| `depoisDe` | ambiente em que a versão precisa ter passado antes |

Quando o banco existir, a impressão sai de `node infra/publicacao/alvo.ts --impressao`, com
`BANCO_MIGRADOR_URL` no ambiente. O endereço não é gravado.

## Segredos

`node infra/publicacao/sortear.ts --alvo ensaio --saida <arquivo fora do repositório>` sorteia
`SESSAO_SEGREDO`, `RECIBO_CHAVE`, `CRON_SECRET`, `SAUDE_SEGREDO` e `CONEXOES_CHAVES` (escrito
como `1:<base64>`), com 32 bytes cada. Os valores
vão para o arquivo, que só quem rodou lê; a tela mostra as impressões, que vão para o `.json` do
ambiente. Sai junto o `EMAIL_SEGREDO`, escrito como `1:<segredo>`, exigido só onde o `.json` diz
`"enviaEmail": true` ([como trocar](../../docs/operacao/email.md#trocar-o-segredo-do-e-mail)). Depois de guardar os valores onde a publicação os lê, apague o arquivo.

Antes de qualquer conexão, o comando de publicar confere cada um: recusa vazio, com espaço nas
pontas, curto, diferente do anotado e o que é de outro ambiente. A impressão é `sha256:` e o
resumo do valor com o nome do segredo e do ambiente na frente.

Trocar um segredo é sortear de novo e mudar a impressão junto. Trocar `RECIBO_CHAVE` invalida o
reenvio do que já foi gravado.

O ambiente local não está aqui: ele é o contêiner de [infra/banco](../banco/README.md).
