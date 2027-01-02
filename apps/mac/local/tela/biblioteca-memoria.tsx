/** Só o roteiro importa esta porta. O simulador de livros e vídeos é o mesmo do site. */
import type { SessaoDeLeitura } from "@app/biblioteca/contrato";
import type { PortaDeCapaDeLivro } from "@app/biblioteca/interface";
import { FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { capasDoMac } from "@app/cliente/mac";
import { respostaNotas, vinculoDaNota } from "@app/notas/contrato";
import {
  consultaBiblioteca,
  type EstadoDaBiblioteca,
  enviarBiblioteca,
} from "../../../web/roteiro/memoria/biblioteca.ts";

type Book = EstadoDaBiblioteca["livros"][number];
const images = new Map<string, string>();
const photos = new Map<string, string>();

function sample() {
  const canvas = document.createElement("canvas");
  canvas.width = 800;
  canvas.height = 1200;
  const context = canvas.getContext("2d");
  if (!context) throw new Error();
  const sky = context.createLinearGradient(0, 0, 0, 1000);
  sky.addColorStop(0, "#13304b");
  sky.addColorStop(1, "#ecb272");
  context.fillStyle = sky;
  context.fillRect(0, 0, 800, 1200);
  context.fillStyle = "#ffedcb";
  context.beginPath();
  context.arc(400, 715, 182, 0, 2 * Math.PI);
  context.fill();
  for (let row = 0; row < 12; row++) {
    context.fillStyle = row % 2 ? "#10435d" : "#30617a";
    context.fillRect(0, 772 + row * 38, 800, 38);
  }
  context.fillStyle = "#fff7e5";
  context.font = "bold 78px Georgia";
  context.textAlign = "center";
  context.fillText("Entardecer", 400, 240);
  return canvas.toDataURL("image/jpeg");
}

export const testPhotos: PortaDeCapaDeLivro = {
  local: true,
  async ler(id) {
    return images.get(id) ?? "";
  },
  nativa: {
    semInternet: false,
    async escolher() {
      return { id: crypto.randomUUID(), width: 800, height: 1200, thumbnail: sample() };
    },
    async descartar() {},
    async enviar(id, _crop, book) {
      images.set(id, sample());
      photos.set(book.id, id);
    },
  },
};

export function bibliotecaEmMemoria(base: PortaDeDados): PortaDeDados {
  if (location.search.includes("sem-biblioteca"))
    return {
      ...base,
      async consultar(name, params, options) {
        if (name === "leituraAtual") throw new FalhaDeDados("indisponivel", "Área ausente.");
        return base.consultar(name, params, options);
      },
    };
  const date = new Date().toISOString();
  const today = date.slice(0, 10);
  const state: EstadoDaBiblioteca = { livros: [], registros: [] };
  const trash = new Map<string, Book>();
  const links = new Map<string, { work_id: string; note_id: string; page: number | null }>();
  let session: SessaoDeLeitura = null;
  let fail = false;
  window.addEventListener("recusar-gravacao", () => {
    fail = true;
  });
  if (!location.search.includes("vazia")) {
    for (const [title, author, page, total] of [
      ["A casa das marés", "Elisa Fontes", 144, 240],
      ["Desenho e silêncio", "Caio Neves", 40, 180],
      ["A cor da tarde", "Helena Maia", null, 172],
      ["Ilhas do sul", "Rui Amaral", null, 236],
      ["Um lugar na janela", "Luz Soares", 170, 170],
      ["Ritmo na página", "Rosa Pinto", 200, 200],
    ] as const) {
      const id = crypto.randomUUID();
      state.livros.push({ id, title, author, version: 1, edition: null, page_count: total });
      if (page)
        state.registros.push({
          id: crypto.randomUUID(),
          obra: id,
          criadoEm: date,
          page,
          minutes: 24,
          version: 1,
          read_on: today,
          deleted: false,
        });
    }
    state.registros.reverse();
  }

  return {
    conta: base.conta,
    async consultar(name, params = {}, options) {
      if (name === "sessaoDeLeitura") return { sessao: session, agora: new Date().toISOString() };
      if (name === "procurarCapas") {
        try {
          const results = await capasDoMac().procurar(params);
          return {
            situacao: "ok",
            capas: results.map((item) => ({ ...item, preview: `/api/v1/capas/${item.cover_id}` })),
          };
        } catch {
          return { situacao: "indisponivel", capas: [] };
        }
      }
      if (name === "obrasExcluidas")
        return {
          obras: [...trash.values(), ...(state.videos ?? []).filter((item) => item.deleted)].map(
            (item) => ({
              id: item.id,
              version: item.version,
              titulo: item.title,
              tipo: "kind" in item ? item.kind : "book",
            }),
          ),
        };
      if (name === "notasDasObras") {
        const { items } = respostaNotas.parse(await base.consultar("notas"));
        const available = items.map((item) => ({ id: item.id, ...vinculoDaNota(item) }));
        return {
          disponiveis: available,
          ligacoes: Array.from(links, ([id, entry]) => {
            const work = [...state.livros, ...(state.videos ?? [])].find(
              (item) => item.id === entry.work_id,
            );
            const note = available.find((item) => item.id === entry.note_id);
            if (!work || !note) return null;
            return {
              id,
              version: 1,
              nota: note,
              obra: { id: work.id, tipo: "kind" in work ? work.kind : "book", titulo: work.title },
              page: entry.page,
              chapter: null,
              season: null,
              episode: null,
            };
          }).filter(Boolean),
        };
      }
      if (name === "resumoDaBiblioteca") {
        if (location.search.includes("negada"))
          throw new FalhaDeDados("sem_permissao", "Sem permissão");
        const books = state.livros.map((book) => ({
          ...book,
          photo_id: photos.get(book.id) ?? null,
          capa: book.cover_id ? `/api/v1/capas/${book.cover_id}` : null,
        }));
        const summary = consultaBiblioteca(
          { ...state, livros: books },
          name,
          today,
          "America/Fortaleza",
          params,
        );
        return { ...(summary as object), busca_de_capas: true };
      }
      return (
        consultaBiblioteca(state, name, today, "America/Fortaleza", params) ??
        base.consultar(name, params, options)
      );
    },
    async enviar(request) {
      if (fail) {
        fail = false;
        throw new FalhaDeDados("sem_resposta", "Não foi salvo. Tente de novo.");
      }
      const { command, changes, entity_id: id, operation_id, observed_version } = request;
      const version = (observed_version ?? 0) + 1;
      const book = state.livros.find((item) => item.id === id);
      const now = new Date().toISOString();
      if (command === "iniciarSessaoDeLeitura") {
        const work = state.livros.find((item) => item.id === changes.work_id?.next);
        if (!work) throw new Error("Obra ausente");
        session = {
          ...work,
          id,
          work_id: work.id,
          version,
          status: "andando",
          accumulated_ms: 0,
          started_at: now,
          page: state.registros.filter((row) => row.obra === work.id).at(-1)?.page ?? null,
          cover_id: work.cover_id ?? null,
          capa: work.capa ?? null,
        };
      } else if (session && session.id === id && command.endsWith("SessaoDeLeitura")) {
        if (command === "encerrarSessaoDeLeitura" || command === "descartarSessaoDeLeitura") {
          if (command === "encerrarSessaoDeLeitura")
            state.registros.push({
              id,
              obra: session.work_id,
              criadoEm: now,
              read_on: today,
              page: changes.page?.next as number | null,
              minutes: Number(changes.minutes?.next ?? 1),
              version: 1,
              deleted: false,
            });
          session = null;
        } else {
          const running = command === "retomarSessaoDeLeitura";
          if (session.started_at)
            session.accumulated_ms += Date.now() - Date.parse(session.started_at);
          session.status = running ? "andando" : "pausada";
          session.started_at = running ? now : null;
          session.version = version;
        }
      } else if (command === "excluirObra" && book) {
        trash.set(id, { ...book, version });
        state.livros = state.livros.filter((entry) => entry.id !== id);
      } else if (command === "alterarObra" && book) {
        for (const field of ["title", "cover_id"])
          if (changes[field]) Object.assign(book, { [field]: changes[field].next });
        if (changes.cover_id) photos.delete(id);
        book.version = version;
      } else if (command === "desfazerExclusaoDeObra" && trash.has(id)) {
        const item = trash.get(id);
        if (item) state.livros.push({ ...item, version });
        trash.delete(id);
      } else if (command === "esvaziarObrasExcluidas") {
        for (const key of trash.keys()) photos.delete(key);
        trash.clear();
        state.videos = (state.videos ?? []).filter((item) => !item.deleted);
      } else if (command === "ligarNotaAObra") {
        links.set(id, {
          work_id: String(changes.work_id?.next),
          note_id: String(changes.note_id?.next),
          page: changes.page?.next as number | null,
        });
      } else if (command === "desligarNotaDaObra") {
        links.delete(id);
      } else {
        return enviarBiblioteca(state, request, today) ?? base.enviar(request);
      }
      return { operation_id, entity_id: id, version, result: "applied", code: null, message: null };
    },
  };
}
