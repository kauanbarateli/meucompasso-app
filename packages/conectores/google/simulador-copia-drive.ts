/** Google de faz de conta: só GET, contas isoladas e nenhuma informação privada no registro. */
export interface ArquivoParaSimular {
  id: string;
  nome: string;
  tipo: string;
  versao: string;
  podeBaixar: boolean;
  bytes: Uint8Array;
  exportacoes?: Readonly<Record<string, Uint8Array>>;
}
export function criarSimuladorDeCopia(
  contas: readonly {
    acesso: string;
    sub: string;
    hd?: string;
    arquivos: readonly ArquivoParaSimular[];
  }[],
) {
  const revogadas = new Set<string>();
  const chamadas: { metodo: string; acao: string }[] = [];
  return {
    chamadas: () => [...chamadas],
    revogar: (acesso: string) => {
      revogadas.add(acesso);
    },
    async transportar(pedido: Request): Promise<Response> {
      pedido.signal.throwIfAborted();
      const url = new URL(pedido.url);
      if (
        url.origin === "https://openidconnect.googleapis.com" &&
        url.pathname === "/v1/userinfo"
      ) {
        chamadas.push({ metodo: pedido.method, acao: "userinfo" });
        if (pedido.method !== "GET") return new Response(null, { status: 400 });
        const acesso = pedido.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
        const conta = contas.find((item) => item.acesso === acesso && !revogadas.has(acesso));
        return conta
          ? Response.json({ sub: conta.sub, ...(conta.hd && { hd: conta.hd }) })
          : new Response(null, { status: 401 });
      }
      const caminho = /^\/drive\/v3\/files\/([A-Za-z0-9_-]+)(\/export)?$/.exec(url.pathname);
      const acao = caminho?.[2]
        ? "exportar"
        : url.searchParams.get("alt") === "media"
          ? "baixar"
          : "metadados";
      chamadas.push({ metodo: pedido.method, acao });
      if (pedido.method !== "GET" || url.origin !== "https://www.googleapis.com" || !caminho)
        return new Response(null, { status: 400 });
      const acesso = pedido.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
      if (revogadas.has(acesso)) return new Response(null, { status: 401 });
      const arquivo = contas
        .find((conta) => conta.acesso === acesso)
        ?.arquivos.find((item) => item.id === caminho[1]);
      if (!arquivo) return new Response(null, { status: 404 });
      if (acao === "metadados")
        return Response.json({
          id: arquivo.id,
          name: arquivo.nome,
          mimeType: arquivo.tipo,
          version: arquivo.versao,
          size: String(arquivo.bytes.byteLength),
          capabilities: { canDownload: arquivo.podeBaixar },
        });
      if (!arquivo.podeBaixar) return new Response(null, { status: 403 });
      const bytes =
        acao === "baixar"
          ? arquivo.bytes
          : arquivo.exportacoes?.[url.searchParams.get("mimeType") ?? ""];
      if (!bytes) return new Response(null, { status: 400 });
      if (acao === "exportar" && bytes.byteLength > 10_000_000)
        return Response.json(
          { error: { errors: [{ reason: "exportSizeLimitExceeded" }] } },
          { status: 403 },
        );
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controle) {
            controle.enqueue(bytes.slice());
            controle.close();
          },
        }),
        { headers: { "content-length": String(bytes.byteLength) } },
      );
    },
  };
}
