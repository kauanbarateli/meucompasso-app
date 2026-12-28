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
/** O que a busca mostra. O nome do espaço não vem na tarefa: quem chama o conhece. */
export interface TarefaEncontradaClickUp {
  id: string;
  titulo: string;
  workspace: string;
  espaco: string;
  lista: { id: string; nome: string };
  responsaveis: readonly string[];
  situacao: string;
  tipo: string;
  prazo: string | null;
  url: string | null;
}
export interface PaginaEncontradaClickUp {
  tarefas: TarefaEncontradaClickUp[];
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

/*
 * A especificação não promete estes campos, e a falta de um deles não pode prender a lista.
 */
const situacaoDe = (v: unknown) => (typeof v === "string" && v ? v : "Sem situação");
const espacoDe = (v: unknown) =>
  v && typeof v === "object" && "id" in v ? id(v.id) : "sem-espaco";
const POR_PAGINA = 100;
/** `last_page` pode não vir: sem ele, a última página é a que traz menos de 100 da origem. */
function proximaPagina(ultima: unknown, recebidas: number, pagina: number) {
  if (ultima !== undefined && typeof ultima !== "boolean") throw new Error();
  return (ultima ?? recebidas < POR_PAGINA) ? null : pagina + 1;
}

async function obter<T>(
  pedido: Pedido,
  url: URL,
  ler: (valor: unknown) => T,
  /** Na leitura de um item, a recusa e o que não existe são respostas, e não falha da conta. */
  semAcesso?: T,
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
    if (semAcesso !== undefined && [401, 403, 404].includes(resposta.status))
      return { situacao: "ok", dados: semAcesso };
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

/**
 * A conta por trás da chave: o número que a identifica e o nome que a pessoa reconhece. Só ao
 * conferir o 403 se distingue do 401: a chave existe, mas não pode ler.
 */
export async function lerContaClickUp(
  pedido: Pedido,
): Promise<ResultadoClickUp<{ id: string; rotulo: string }> | { situacao: "proibida" }> {
  let proibida = false;
  const transportar: TransporteClickUp = async (requisicao) => {
    const resposta = await pedido.transportar(requisicao);
    proibida = resposta.status === 403;
    return resposta;
  };
  const conta = await obter({ ...pedido, transportar }, new URL(`${API}/user`), (resposta) => {
    const usuario = objeto(objeto(resposta).user);
    const nome = [usuario.username, usuario.email].find(
      (valor): valor is string => typeof valor === "string" && valor !== "",
    );
    return { id: id(usuario.id), rotulo: (nome ?? "Conta do ClickUp").slice(0, 254) };
  });
  return proibida ? { situacao: "proibida" } : conta;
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
    const recebidas = lista(dados.tasks);
    const tarefas = recebidas.flatMap((item): TarefaClickUp[] => {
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
      const pasta = objeto(linha.list);
      return [
        {
          id: id(linha.id),
          titulo: texto(linha.name),
          descricao: typeof linha.description === "string" ? linha.description : "",
          espaco: espacoDe(linha.space),
          lista: id(pasta.id),
          situacao: situacaoDe(estado.status),
          tipo: typeof estado.type === "string" ? estado.type : "unknown",
          prazo: typeof linha.due_date === "string" ? linha.due_date : null,
          fechadaEm,
          responsaveis,
          url: typeof linha.url === "string" ? linha.url : null,
        },
      ];
    });
    return { tarefas, proxima: proximaPagina(dados.last_page, recebidas.length, pedido.pagina) };
  });
}

function lerEncontrada(valor: unknown, workspace: string): TarefaEncontradaClickUp {
  const linha = objeto(valor);
  const estado = objeto(linha.status);
  const pasta = objeto(linha.list);
  return {
    id: id(linha.id),
    titulo: texto(linha.name),
    workspace,
    espaco: espacoDe(linha.space),
    lista: { id: id(pasta.id), nome: typeof pasta.name === "string" ? pasta.name : "" },
    responsaveis: lista(linha.assignees).flatMap((item) => {
      const pessoa = objeto(item);
      return typeof pessoa.username === "string" && pessoa.username ? [pessoa.username] : [];
    }),
    situacao: situacaoDe(estado.status),
    tipo: typeof estado.type === "string" ? estado.type : "unknown",
    prazo: typeof linha.due_date === "string" ? linha.due_date : null,
    url: typeof linha.url === "string" ? linha.url : null,
  };
}

/**
 * Uma página das listas ou dos espaços dados, de qualquer responsável, com subtarefas e
 * fechadas. O provedor não procura por título: quem chama compara.
 */
export function procurarPaginaClickUp(
  pedido: Pedido & {
    workspace: string;
    pagina: number;
  } & ({ listas: readonly string[] } | { espacos: readonly string[] }),
) {
  if (!Number.isSafeInteger(pedido.pagina) || pedido.pagina < 0)
    throw new Error("Pedido de página inválido.");
  const [filtro, valores] =
    "listas" in pedido ? ["list_ids[]", pedido.listas] : ["space_ids[]", pedido.espacos];
  // Sem filtro o provedor devolveria a conta inteira, fora do que foi escolhido.
  if (!valores.length) throw new Error("Pedido de página inválido.");
  const url = new URL(`${API}/team/${encodeURIComponent(pedido.workspace)}/task`);
  url.searchParams.set("page", String(pedido.pagina));
  url.searchParams.set("include_closed", "true");
  url.searchParams.set("subtasks", "true");
  for (const valor of valores) url.searchParams.append(filtro, valor);
  return obter(pedido, url, (resposta): PaginaEncontradaClickUp => {
    const dados = objeto(resposta);
    const tarefas = lista(dados.tasks).map((item) => lerEncontrada(item, pedido.workspace));
    return { tarefas, proxima: proximaPagina(dados.last_page, tarefas.length, pedido.pagina) };
  });
}

/** Qualquer tarefa que a conta alcança. Nulo quando não existe ou o acesso não chega nela. */
export function lerTarefaClickUp(pedido: Pedido & { tarefa: string }) {
  const url = new URL(`${API}/task/${encodeURIComponent(pedido.tarefa)}`);
  return obter<TarefaEncontradaClickUp | null>(
    pedido,
    url,
    (resposta) => lerEncontrada(resposta, id(objeto(resposta).team_id)),
    null,
  );
}
