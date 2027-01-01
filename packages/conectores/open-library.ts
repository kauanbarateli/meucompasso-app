/**
 * A Open Library, para achar a capa de um livro (ADR 0147). Sai daqui só o que descreve o livro:
 * título, autor ou ISBN. O serviço pede que o app se identifique com um contato, e é o único dado
 * que vai junto.
 */

const BUSCA = "https://openlibrary.org/search.json";
const CAPAS = "https://covers.openlibrary.org/b/id";
const PRAZO_MS = 8000;
const IMAGEM_MAXIMA = 2 * 1024 * 1024;
const OPCOES = 4;

export interface PedidoDeCapa {
  title?: string | undefined;
  author?: string | undefined;
  isbn?: string | undefined;
}

export interface CapaDaOpenLibrary {
  cover_id: number;
  title: string;
  author: string | null;
  year: number | null;
}

export interface ImagemDaCapa {
  tipo: "image/jpeg" | "image/png";
  bytes: Uint8Array<ArrayBuffer>;
}

const objeto = (valor: unknown): Record<string, unknown> =>
  valor !== null && typeof valor === "object" ? (valor as Record<string, unknown>) : {};
const texto = (valor: unknown) =>
  typeof valor === "string" && valor.trim() ? valor.trim().slice(0, 200) : null;
const numero = (valor: unknown) =>
  typeof valor === "number" && Number.isInteger(valor) && valor > 0 && valor <= 2147483647
    ? valor
    : null;
const lista = (valor: unknown): unknown[] => (Array.isArray(valor) ? valor : []);

/** A edição que casou com o pedido tem a capa e o título no idioma dela; a obra é a reserva. */
function capaDe(doc: unknown): CapaDaOpenLibrary | null {
  const obra = objeto(doc);
  const edicao = objeto(lista(objeto(obra.editions).docs)[0]);
  const cover_id = numero(edicao.cover_i) ?? numero(obra.cover_i);
  const title = texto(edicao.title) ?? texto(obra.title);
  if (!cover_id || !title) return null;
  return {
    cover_id,
    title,
    author: texto(lista(obra.author_name)[0]),
    year: numero(obra.first_publish_year),
  };
}

export function criarOpenLibrary({
  agente,
  buscar = fetch,
  prazoMs = PRAZO_MS,
}: {
  /** O `User-Agent` pedido pelo serviço: o nome do app e o contato de quem o mantém. */
  agente: string;
  buscar?: typeof fetch;
  prazoMs?: number;
}) {
  const pedir = (endereco: URL) =>
    buscar(endereco, {
      headers: { "user-agent": agente },
      signal: AbortSignal.timeout(prazoMs),
    });

  return {
    async procurar({ title, author, isbn }: PedidoDeCapa): Promise<CapaDaOpenLibrary[]> {
      const endereco = new URL(BUSCA);
      if (isbn) endereco.searchParams.set("q", `isbn:${isbn}`);
      else {
        if (title) endereco.searchParams.set("title", title);
        if (author) endereco.searchParams.set("author", author);
      }
      endereco.searchParams.set("lang", "pt");
      endereco.searchParams.set("limit", "10");
      endereco.searchParams.set(
        "fields",
        "title,author_name,first_publish_year,cover_i,editions,editions.title,editions.cover_i",
      );
      const resposta = await pedir(endereco);
      if (!resposta.ok) throw new Error(`Open Library respondeu ${resposta.status}.`);
      const { docs } = objeto(await resposta.json());
      if (!Array.isArray(docs)) throw new Error("Resposta da Open Library fora do formato.");
      const achadas = new Map<number, CapaDaOpenLibrary>();
      for (const doc of docs) {
        const capa = capaDe(doc);
        if (capa && !achadas.has(capa.cover_id)) achadas.set(capa.cover_id, capa);
        if (achadas.size === OPCOES) break;
      }
      return [...achadas.values()];
    },

    /** `null` quando não há capa com esse número. */
    async imagem(coverId: number): Promise<ImagemDaCapa | null> {
      // Sem `default=false` o serviço devolve uma imagem em branco no lugar da recusa.
      const resposta = await pedir(new URL(`${CAPAS}/${coverId}-M.jpg?default=false`));
      if (resposta.status === 404) return null;
      const tipo = resposta.headers.get("content-type")?.split(";")[0]?.trim();
      if (!resposta.ok || (tipo !== "image/jpeg" && tipo !== "image/png")) {
        throw new Error(`Capa da Open Library recusada (${resposta.status}).`);
      }
      const bytes = new Uint8Array(await resposta.arrayBuffer());
      if (bytes.byteLength > IMAGEM_MAXIMA) throw new Error("Capa da Open Library grande demais.");
      return { tipo, bytes };
    },
  };
}

export type OpenLibrary = ReturnType<typeof criarOpenLibrary>;
