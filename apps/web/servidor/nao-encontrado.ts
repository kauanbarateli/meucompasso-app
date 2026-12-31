/** Resposta uniforme para caminhos desconhecidos da API, sem repetir o endereço pedido. */
export function recursoNaoEncontrado() {
  return Response.json(
    { error: { code: "nao_encontrado", message: "Recurso não encontrado." } },
    { status: 404, headers: { "cache-control": "no-store" } },
  );
}
