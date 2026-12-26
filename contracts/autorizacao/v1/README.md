# Autorização v1

O exemplo descreve os parâmetros do pedido de autorização codificados na URL. O cliente gera um verificador PKCE de alta entropia e guarda o estado e o verificador localmente; o exemplo usa apenas valores sintéticos. O servidor confere o cliente e o retorno cadastrados, mostra conta e capacidades e devolve código de uso único e estado. O cliente compara o estado antes da troca. Código, tokens e verificadores não entram em diagnóstico.

A resposta da troca e a renovação seguem o provedor OAuth 2.1 da versão fixada. As capacidades são consultadas no servidor a cada pedido, nunca aceitas do cliente ou do token como fonte de autorização. O exemplo é validado pelo teste de autorização em `packages/servidor/tests/autorizacao.banco.test.ts`.
