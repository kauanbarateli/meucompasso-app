/**
 * Os caminhos que a rota de autorização atende. A lista é daqui para os testes cobrarem a
 * trava de um por um: caminho novo entra nela, ou a rota responde 404.
 */
export const CAMINHOS_DA_AUTORIZACAO = [
  "/oauth/aceite",
  "/oauth/entrada",
  "/oauth/oauth2/authorize",
  "/oauth/oauth2/token",
  "/oauth/aparelho/encerrar",
  "/oauth/.well-known/oauth-authorization-server",
] as const;
