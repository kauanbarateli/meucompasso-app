/** Onde o cliente MCP descobre quem autoriza o recurso /api/mcp (RFC 9728). */
export function metadadosDoRecursoDosAgentes(): Response {
  const origem = process.env.APP_ORIGEM;
  if (!origem) throw new Error("Falta a variável de ambiente APP_ORIGEM.");
  return Response.json({
    resource: `${origem}/api/mcp`,
    authorization_servers: [`${origem}/oauth`],
    bearer_methods_supported: ["header"],
    // Sem ele o cliente não recebe renovação, e o acesso acaba em uma hora.
    scopes_supported: ["offline_access"],
  });
}
