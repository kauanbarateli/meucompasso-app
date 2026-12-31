/** Drive sintético isolado por credencial. Não recebe nem devolve dados reais. */
export interface ArquivoSintetico {
  id: string;
  nome: string;
  tipo: string;
  pasta: string;
  unidade: string | null;
}
export interface ContaSintetica {
  acesso: string;
  arquivos: readonly ArquivoSintetico[];
  unidades: readonly { id: string; nome: string }[];
  amplo: boolean;
  selecionados: readonly string[];
}

export function criarDriveSimulado(contas: readonly ContaSintetica[], tamanhoPagina = 100) {
  if (!Number.isInteger(tamanhoPagina) || tamanhoPagina < 1 || tamanhoPagina > 100)
    throw new Error("Tamanho de página inválido.");
  if (new Set(contas.map((conta) => conta.acesso)).size !== contas.length)
    throw new Error("Credencial sintética repetida.");
  const revogadas = new Set<string>();
  const chamadas: { metodo: string; rota: string }[] = [];
  const cursores = new Map<string, { acesso: string; chave: string; indice: number }>();
  let sequencia = 0;
  function paginar<T>(
    itens: readonly T[],
    acesso: string,
    url: URL,
  ): { itens: T[]; proxima: string | null } | null {
    const token = url.searchParams.get("pageToken");
    const parametros = new URLSearchParams(url.searchParams);
    parametros.delete("pageToken");
    const chave = `${url.pathname}?${parametros}`;
    const salvo = token ? cursores.get(token) : null;
    if (token && (!salvo || salvo.acesso !== acesso || salvo.chave !== chave)) return null;
    const indice = salvo?.indice ?? 0;
    const proximoIndice = indice + tamanhoPagina;
    let proxima: string | null = null;
    if (proximoIndice < itens.length) {
      proxima = `pagina-${++sequencia}`;
      cursores.set(proxima, { acesso, chave, indice: proximoIndice });
    }
    return { itens: itens.slice(indice, proximoIndice), proxima };
  }
  return {
    revogar(acesso: string) {
      revogadas.add(acesso);
    },
    pedidos() {
      return chamadas.map((chamada) => ({ ...chamada }));
    },
    async transportar(pedido: Request): Promise<Response> {
      pedido.signal.throwIfAborted();
      const url = new URL(pedido.url);
      chamadas.push({ metodo: pedido.method, rota: url.pathname });
      if (pedido.method !== "GET" || url.origin !== "https://www.googleapis.com")
        return new Response(null, { status: 405 });
      const acesso = pedido.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
      const conta = contas.find((item) => item.acesso === acesso);
      if (!conta || !acesso || revogadas.has(acesso)) return new Response(null, { status: 401 });
      if (url.pathname === "/drive/v3/drives") {
        if (!conta.amplo) return new Response(null, { status: 403 });
        const pagina = paginar(conta.unidades, acesso, url);
        if (!pagina) return new Response(null, { status: 400 });
        return Response.json({
          drives: pagina.itens.map((item) => ({ id: item.id, name: item.nome })),
          ...(pagina.proxima && { nextPageToken: pagina.proxima }),
        });
      }
      if (url.pathname === "/drive/v3/files") {
        if (!conta.amplo) return new Response(null, { status: 403 });
        const q = url.searchParams.get("q") ?? "";
        const pasta = /'([A-Za-z0-9_-]+)' in parents/.exec(q)?.[1];
        const busca = /name contains '((?:\\.|[^'])*)'/.exec(q)?.[1]?.replace(/\\(.)/g, "$1");
        const unidade = url.searchParams.get("driveId");
        const visiveis = conta.arquivos.filter(
          (item) =>
            (!pasta || item.pasta === pasta) &&
            (!busca || item.nome.includes(busca)) &&
            (!unidade || item.unidade === unidade),
        );
        const pagina = paginar(visiveis, acesso, url);
        if (!pagina) return new Response(null, { status: 400 });
        return Response.json({
          files: pagina.itens.map((item) => ({
            id: item.id,
            name: item.nome,
            mimeType: item.tipo,
          })),
          incompleteSearch: false,
          ...(pagina.proxima && { nextPageToken: pagina.proxima }),
        });
      }
      const caminho = /^\/drive\/v3\/files\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
      if (!caminho?.[1]) return new Response(null, { status: 404 });
      const item = conta.arquivos.find((arquivo) => arquivo.id === caminho[1]);
      if (!item || (!conta.amplo && !conta.selecionados.includes(item.id)))
        return new Response(null, { status: 404 });
      return Response.json({ id: item.id, name: item.nome, mimeType: item.tipo, trashed: false });
    },
  };
}
