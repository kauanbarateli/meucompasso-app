const respostas = {
  sessao_expirada: { status: 401, code: "sem_sessao" },
  limite: { status: 429, code: "limite_temporario" },
  indisponivel: { status: 503, code: "indisponivel" },
} as const;

export type FalhaSimulada = keyof typeof respostas | "resposta_perdida";

export function comFalhasProgramadas(
  tratar: (pedido: Request) => Promise<Response>,
  roteiro: readonly FalhaSimulada[],
) {
  const fila = Array.from(roteiro);
  return async (pedido: Request) => {
    const caminho = new URL(pedido.url).pathname;
    const falha =
      pedido.method === "PUT" && caminho.startsWith("/api/v1/timbro/transcripts/")
        ? fila.shift()
        : undefined;
    if (!falha) return tratar(pedido);
    if (falha === "resposta_perdida") {
      const resposta = await tratar(pedido);
      if (!resposta.ok) return resposta;
      await resposta.body?.cancel();
      throw new TypeError("Resposta de publicação perdida na simulação.");
    }
    const { status, code } = respostas[falha];
    return Response.json(
      { code, requestId: "simulacao" },
      {
        status,
        headers: {
          "cache-control": "no-store",
          ...(falha === "limite" ? { "retry-after": "2" } : {}),
        },
      },
    );
  };
}
