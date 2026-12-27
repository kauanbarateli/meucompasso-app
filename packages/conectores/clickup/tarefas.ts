/** Leituras ClickUp. O transporte é entregue pela composição; não há chamadas implícitas nem reenvio. */
export type TransporteClickUp = (pedido: Request) => Promise<Response>;
export type ResultadoClickUp<T> =
  | { situacao: "ok"; dados: T }
  | { situacao: "limite"; esperarSegundos: number | null }
  | { situacao: "revogada" };

export interface EspacoClickUp {
  id: string;
  nome: string;
}
export interface ListaClickUp {
  id: string;
  nome: string;
  espaco: string;
}
export interface TarefaClickUp {
  id: string;
  titulo: string;
  descricao: string;
  espaco: string;
  lista: string;
  situacao: string;
  tipo: string;
  prazo: string | null;
  fechadaEm: string | null;
  responsaveis: readonly string[];
  url: string | null;
}
export interface PaginaClickUp {
  tarefas: TarefaClickUp[];
  proxima: number | null;
}
interface Pedido {
  acesso: string;
  sinal: AbortSignal;
  transportar: TransporteClickUp;
}
const API = "https://api.clickup.com/api/v2";
const texto = (v: unknown) => {
  if (typeof v !== "string" || !v) throw new Error();
  return v;
};
const objeto = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
  return v as Record<string, unknown>;
};
const lista = (v: unknown): unknown[] => {
  if (!Array.isArray(v)) throw new Error();
  return v;
};
const id = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) ? String(v) : texto(v);

async function obter<T>(
  pedido: Pedido,
  url: URL,
  ler: (valor: unknown) => T,
): Promise<ResultadoClickUp<T>> {
  try {
    pedido.sinal.throwIfAborted();
    const resposta = await pedido.transportar(
      new Request(url, {
        headers: { authorization: pedido.acesso },
        redirect: "error",
        signal: pedido.sinal,
      }),
    );
    if (resposta.status === 401 || resposta.status === 403) return { situacao: "revogada" };
    if (resposta.status === 429) {
      const valor = resposta.headers.get("retry-after");
      const segundos = valor && /^\d+$/.test(valor) ? Number(valor) : null;
      return {
        situacao: "limite",
        esperarSegundos: segundos !== null && Number.isSafeInteger(segundos) ? segundos : null,
      };
    }
    if (!resposta.ok) throw new Error();
    const dados = ler(await resposta.json());
    pedido.sinal.throwIfAborted();
    return { situacao: "ok", dados };
  } catch {
    // O provedor pode incluir credenciais e conteúdo particular em erros.
    throw new Error("Não foi possível consultar o serviço de tarefas.");
  }
}

export function lerIdentidadeClickUp(pedido: Pedido) {
  return obter(pedido, new URL(`${API}/user`), (resposta) => id(objeto(objeto(resposta).user).id));
}

export function listarWorkspacesClickUp(pedido: Pedido) {
  return obter(pedido, new URL(`${API}/team`), (resposta) =>
    lista(objeto(resposta).teams).map((item) => {
      const linha = objeto(item);
      return { id: id(linha.id), nome: texto(linha.name) };
    }),
  );
}

export function listarEspacosClickUp(pedido: Pedido & { workspace: string }) {
  const url = new URL(`${API}/team/${encodeURIComponent(pedido.workspace)}/space`);
  url.searchParams.set("archived", "false");
  return obter(pedido, url, (resposta) =>
    lista(objeto(resposta).spaces).map((item) => {
      const linha = objeto(item);
      return { id: id(linha.id), nome: texto(linha.name) };
    }),
  );
}

export function listarPastasClickUp(pedido: Pedido & { espaco: string }) {
  const url = new URL(`${API}/space/${encodeURIComponent(pedido.espaco)}/folder`);
  url.searchParams.set("archived", "false");
  return obter(pedido, url, (resposta) =>
    lista(objeto(resposta).folders).map((item) => {
      const linha = objeto(item);
      return { id: id(linha.id), nome: texto(linha.name) };
    }),
  );
}

export function listarListasClickUp(pedido: Pedido & { espaco: string; pasta?: string }) {
  const caminho = pedido.pasta
    ? `folder/${encodeURIComponent(pedido.pasta)}`
    : `space/${encodeURIComponent(pedido.espaco)}`;
  const url = new URL(`${API}/${caminho}/list`);
  url.searchParams.set("archived", "false");
  return obter(pedido, url, (resposta) =>
    lista(objeto(resposta).lists).map((item) => {
      const linha = objeto(item);
      return { id: id(linha.id), nome: texto(linha.name), espaco: pedido.espaco };
    }),
  );
}

/** Uma página por chamada: só o titular atribuído e as fechadas dentro do intervalo. */
export function lerPaginaClickUp(
  pedido: Pedido & {
    workspace: string;
    responsavel: string;
    pagina: number;
    fechadasDesde: string;
  },
) {
  if (
    !Number.isSafeInteger(pedido.pagina) ||
    pedido.pagina < 0 ||
    !Number.isFinite(Date.parse(pedido.fechadasDesde))
  )
    throw new Error("Pedido de página inválido.");
  const url = new URL(`${API}/team/${encodeURIComponent(pedido.workspace)}/task`);
  url.searchParams.set("page", String(pedido.pagina));
  url.searchParams.append("assignees[]", pedido.responsavel);
  url.searchParams.set("include_closed", "true");
  url.searchParams.set("subtasks", "true");
  const limite = Date.parse(pedido.fechadasDesde);
  return obter(pedido, url, (resposta): PaginaClickUp => {
    const dados = objeto(resposta);
    const tarefas = lista(dados.tasks).flatMap((item): TarefaClickUp[] => {
      const linha = objeto(item);
      const responsaveis = lista(linha.assignees).map((pessoa) => id(objeto(pessoa).id));
      const fechadaEm = linha.date_closed == null ? null : texto(linha.date_closed);
      if (!responsaveis.includes(pedido.responsavel)) return [];
      if (
        fechadaEm !== null &&
        (!/^\d+$/.test(fechadaEm) || !Number.isSafeInteger(Number(fechadaEm)))
      )
        throw new Error();
      if (fechadaEm !== null && Number(fechadaEm) < limite) return [];
      const estado = objeto(linha.status);
      const espaco = objeto(linha.space);
      const pasta = objeto(linha.list);
      return [
        {
          id: id(linha.id),
          titulo: texto(linha.name),
          descricao: typeof linha.description === "string" ? linha.description : "",
          espaco: id(espaco.id),
          lista: id(pasta.id),
          situacao: texto(estado.status),
          tipo: typeof estado.type === "string" ? estado.type : "unknown",
          prazo: typeof linha.due_date === "string" ? linha.due_date : null,
          fechadaEm,
          responsaveis,
          url: typeof linha.url === "string" ? linha.url : null,
        },
      ];
    });
    if (typeof dados.last_page !== "boolean") throw new Error();
    return { tarefas, proxima: dados.last_page ? null : pedido.pagina + 1 };
  });
}
