# Uma forma de autorizar Mac, Timbro e agentes

**Decisão.** Usar o provedor OAuth do Better Auth 1.7.32 atrás da porta de identidade, com código de uso único, PKCE e concessões por cliente consultadas em tabela própria. O registro aberto permanece desabilitado. O adaptador confere a concessão e a sessão na renovação, invalida tokens ao revogar e vincula cada família à geração da concessão. As capacidades efetivas são a interseção das atuais e das aceitas.

Uma emissão concorrente com a revogação pode retornar token; não se considera a resposta uma garantia de acesso. O vínculo de geração impede o uso do token e a renovação, inclusive depois de nova autorização do cliente. A prova com parada e sua contraprova, além de 50 corridas de troca e 50 de renovação, estão no [relatório PR-09](../provas/PR-09/relatorio.md). O retorno nativo e seus riscos estão na [comparação](../provas/PR-09/retornos.md).

A biblioteca usa o relógio do processo para a validade do pedido assinado, do código de autorização e dos tokens. Essa exceção é aceita porque substituir o protocolo aumentaria o risco; o teste de dez minutos simula o relógio do processo. O código próprio continua recebendo o relógio por parâmetro.

## Limpeza por prazo

A limpeza diária do FN-04 também apaga o que a autorização deixa para trás:

| O que | Vale | Sai |
|---|---|---|
| token de acesso | 1 hora | um dia depois de vencer |
| token de renovação, já trocado ou não | 30 dias | um dia depois de vencer |
| código de autorização e outros valores temporários da biblioteca (`identity.verification`) | o código, 10 minutos | um dia depois de vencer |
| vínculo do código (`authorization_code_grant`) | enquanto houver token da família | um dia depois de criado **e** sem token que aponte para ele |

O renovado já trocado nunca sai antes de vencer: é por ele que o reuso é percebido e a família, derrubada. O dia do vínculo cobre a troca em andamento, em que a biblioteca já consumiu o código e ainda não gravou os tokens. Os vínculos que já existiam contam o dia a partir da migração.

**Ameaça.** A limpeza atravessa contas nas tabelas de login. Um erro nela, ou quem tomar o papel do executor, poderia ler credenciais, derrubar acessos vivos ou apagar o vínculo de uma família em uso.

**Motivo.** O `app_worker` passa a alcançar `identity` porque é o papel da limpeza, e o `app_service`, que atende o login, não ganha trabalho periódico.

**Limite.** O executor vê só o número da linha, o vencimento e o vínculo, que é o resumo do código: vê o resumo, nunca o código. Também não vê token, valor, pessoa nem e-mail. O banco só o deixa apagar o que venceu há mais de 24 horas pelo relógio dele, e o vínculo, só sem token. A leitura do executor mostra todas as linhas de propósito: a conferência do vínculo roda com as regras dele, e um token escondido faria o vínculo em uso parecer livre.

Cada tabela sai em lotes de 1.000, um por transação; a falha de uma não prende as outras, e o diagnóstico leva o nome da tabela e a contagem. Ficam de fora as sessões vencidas (MC03-02), os consentimentos, as chaves (`jwks`) e `oauthClientAssertion`, que não é usada.

## Retorno no navegador

O navegador aplica `form-action` também ao redirecionamento que responde ao formulário. A tela de aceite libera, além de si mesma, só o retorno daquele pedido, que a biblioteca conferiu com o cadastro antes de assinar a consulta: a origem, em HTTPS e loopback, ou o esquema, no esquema próprio.

**Retorno em endereço IPv6 não é atendido**, `[::1]` incluído. A política de conteúdo não tem como nomear um endereço IPv6, e liberar `http:` ou `https:` inteiro abriria o formulário para qualquer destino. O aceite é recusado antes de gravar, e o aplicativo deve usar `127.0.0.1`. A [RFC 8252](https://www.rfc-editor.org/rfc/rfc8252.html#section-7.3) prevê os dois; se um cliente só puder usar IPv6, o retorno precisa de outra forma de entrega, a decidir em MC02-02.

## Limites conhecidos

- **Limpeza.** Os lotes repetem até acabar, sem teto de tempo por chamada, e as colunas de vencimento dos tokens não têm índice. Não foi medido com muitas linhas.
- **Ordem da limpeza.** As tabelas de autorização saem antes de recibos, diário e fila. Se a hospedagem cortar a chamada ali, esses esperam o dia seguinte.
- **Sessões vencidas** continuam no banco até MC03-02.
- **Tentativas por endereço de rede.** Em produção, o limite de tentativas da biblioteca é dividido por todas as pessoas, até MC03-04.
- **Cadastro de retornos.** Ainda aceita host com `*` ou `;` e o esquema `blob:`, que a tela de aceite levaria para `form-action`. O cadastro só se faz por código, nos testes. MC02-02 valida antes de haver cadastro em produção.

## Passagem para MC02-02

As telas finais, o cadastro de clientes em produção e a entrega do retorno no Mac são de MC02-02. Além disso:

- **Telas e cadastro saem de `packages/servidor`.** As telas vão para `apps/web`; clientes autorizados e capacidades, para o módulo conta. A revogação ganha uma função própria: hoje os testes fazem `UPDATE` direto.
- **`app_service` enxerga a concessão de qualquer conta.** As políticas dessas tabelas não filtram titular, e o isolamento depende das consultas.
- **Sair do navegador encerra só aquele navegador.** Hoje derruba também Mac, Timbro e agentes, porque o token exige a sessão em que foi aceito. Trocar a senha, revogar o aparelho e "sair de todos" é que encerram os outros. MC02-02 separa a vida da autorização da vida da sessão do navegador.
- **Confirmar duas vezes gera dois códigos** válidos por dez minutos. MC02-02 consome o pedido na primeira confirmação.
