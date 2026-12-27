# E-mail da conta: o que falta decidir e fazer

Hoje nada sai desta máquina: o envio é provado com um provedor de faz de conta. Para o aplicativo mandar confirmação e recuperação a qualquer pessoa, falta o abaixo, na ordem. Preços e cotas de provedores **não foram pesquisados**.

| # | O que o responsável faz | Por quê |
|---|---|---|
| 1 | Escolhe e registra um domínio | o endereço de envio precisa ser do produto |
| 2 | Escolhe o provedor de envio e o plano, e aprova o custo | nenhum gasto foi aprovado |
| 3 | No DNS do domínio, cria os registros que o provedor mostrar: SPF, DKIM e DMARC | sem eles a mensagem cai no spam ou é recusada |
| 4 | Liga o segundo fator no provedor e no registro do domínio | quem entra neles manda e-mail em nome do produto |
| 5 | Grava a chave do provedor nos segredos da hospedagem, um valor por ambiente | o ensaio não envia com a credencial da produção |
| 6 | Grava o `EMAIL_SEGREDO` sorteado para o ambiente, e marca `"enviaEmail": true` no `.json` dele | cifra o link na fila e o resumo dos endereços, separado do segredo das sessões |

Ao escolher o provedor, confirme na documentação dele se:

- aceita chave de idempotência por mensagem (sem isso, uma resposta perdida gera mensagem repetida);
- avisa devolução e reclamação, e como assina o aviso;
- qual é a cota por dia e por segundo, para ajustar o limite em `packages/servidor/email.ts`.

Regra do Gmail para quem envia, lida em 27/12/2026 na [página oficial](https://support.google.com/a/answer/81126): todo remetente precisa de SPF ou DKIM, DNS direto e reverso e TLS; acima de 5.000 mensagens por dia, SPF, DKIM e DMARC; reclamação de spam abaixo de 0,3%, com 0,1% como alvo. As regras dos outros provedores não foram lidas.

## Depois, com a equipe

1. Escrever o adaptador do provedor e a rota que recebe devolução e reclamação.
2. Trocar o `remetente` em [`infra/ambientes`](../../infra/ambientes/README.md) pelo endereço de verdade.
3. Acrescentar o provedor à lista de fornecedores e à política de privacidade: ele recebe o endereço e o link.
4. Mandar as três mensagens para três provedores comuns e conferir que chegam fora do spam, em até 2 minutos. **Não medido.**

## Trocar o segredo do e-mail

`EMAIL_SEGREDO` é `número:segredo`. O primeiro da lista grava; os demais só leem.

1. Sorteie o novo, ponha na frente com o número seguinte (`2:<novo>,1:<anterior>`), troque a impressão no `.json` do ambiente pela do novo e publique.
2. Depois de um dia, que é o prazo mais longo de uma mensagem, tire o anterior e publique de novo.

Ao tirar o anterior, **esquecem-se as supressões gravadas com ele**: os endereços que devolveram ou reclamaram voltam a receber até devolver de novo. Quem quiser mantê-las espera os seis meses da supressão antes do passo 2. Mensagem que não abre é desistida e aparece no registro com o código `ilegivel`.

## Para o dia em que houver provedor

- `deVerdade` vem do provedor montado, e não de um valor fixo na montagem: é ele que passa a exigir `EMAIL_SEGREDO`.
- O segredo de desenvolvimento é recusado onde há envio de verdade, mesmo informado na variável.
- Falta a tela para reativar um endereço suprimido. Hoje ele só volta a receber quando a supressão vence, em seis meses, e isso vale também para o aviso de segurança.
- Falta o aviso dentro do aplicativo de que o e-mail da conta não está recebendo.
