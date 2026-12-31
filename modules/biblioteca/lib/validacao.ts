import type { Id } from "@app/base/identificadores";
import type { Campos, Contexto, Impedimento } from "@app/servidor/modulo";
import {
  type AlteracaoDeObra,
  CODIGOS,
  type EntradaAssistido,
  type EntradaFilme,
  type EntradaLeitura,
  type EntradaLivro,
  type EntradaSerie,
} from "../contrato.ts";
import { montarProgressoDeLeitura, recusaDoRegistro } from "../dominio.ts";
import { type Recusa, recusaDaNovaMedida, recusaDoEpisodio, recusaDoMinuto } from "./assistir.ts";
import { paraDominio } from "./leitura.ts";
import {
  assistidos,
  ativos,
  camposDoAssistido,
  camposDoRegistro,
  obras,
  obrasPresentes,
  registros,
  todasAsObras,
} from "./tabelas.ts";

const inexistente = { code: "nao_encontrado", message: "Registro não encontrado." };

function conferirPagina(
  pagina: number | null,
  total: number | null,
  paginaAnterior: number | null,
  confirmouVolta: boolean,
): Impedimento | null {
  const mensagem = recusaDoRegistro({ pagina, total, paginaAnterior, confirmouVolta });
  if (!mensagem) return null;
  return {
    code:
      pagina !== null && total !== null && pagina > total
        ? CODIGOS.paginaAcimaDoTotal
        : CODIGOS.confirmarVolta,
    message: mensagem,
  };
}

export async function impedirNovoLivro(_contexto: Contexto, _id: Id, campos: Campos) {
  const { page_count, initial_page } = campos as EntradaLivro;
  return conferirPagina(initial_page, page_count, null, false);
}

export async function impedirNovaLeitura(contexto: Contexto, _id: Id, campos: Campos) {
  const { work_id, page, confirmed_rewind } = campos as EntradaLeitura;
  const livro = await obras(contexto)
    .where("id", "=", work_id)
    .select("page_count")
    .executeTakeFirst();
  if (!livro) return inexistente;
  const linhas = await ativos(contexto)
    .where("work_id", "=", work_id)
    .where("page", "is not", null)
    .select("page")
    .orderBy("read_on", "desc")
    .orderBy("entry_order", "desc")
    .limit(1)
    .executeTakeFirst();
  return conferirPagina(page, livro.page_count, linhas?.page ?? null, confirmed_rewind);
}

/** Reaplica a edição sobre o que está gravado, depois de o serviço resolver os conflitos de campo. */
export async function impedirMudancaNaLeitura(contexto: Contexto, id: Id, campos: Campos) {
  const atual = await registros(contexto)
    .where("id", "=", id)
    .select(camposDoRegistro)
    .executeTakeFirst();
  if (!atual) return inexistente;
  const {
    page,
    minutes,
    deleted,
    confirmed_rewind = false,
  } = campos as {
    page?: number | null;
    minutes?: number | null;
    deleted?: boolean;
    confirmed_rewind?: boolean;
  };
  if (atual.deleted_at !== null && deleted === undefined) return inexistente;
  // Na exclusão, as medidas servem para conferir o que a pessoa viu.
  if (deleted === true && (page !== atual.page || minutes !== atual.minutes)) {
    return { code: "invalido", message: "Confira as medidas do registro antes de excluir." };
  }
  const obra = await obras(contexto)
    .where("id", "=", atual.work_id)
    .select("page_count")
    .executeTakeFirst();
  if (!obra) return inexistente;
  const total = obra.page_count;
  const depois = {
    ...atual,
    page: page === undefined ? atual.page : page,
    minutes: minutes === undefined ? atual.minutes : minutes,
  };
  if (depois.page === null && depois.minutes === null) {
    return { code: "invalido", message: "Preencha a página, os minutos ou os dois." };
  }
  const excesso = conferirPagina(depois.page, total, null, true);
  if (excesso) return excesso;
  const linhas = await ativos(contexto)
    .where("work_id", "=", atual.work_id)
    .where("page", "is not", null)
    .select(camposDoRegistro)
    .orderBy("read_on", "desc")
    .orderBy("entry_order", "desc")
    .limit(2)
    .execute();
  const outros = linhas.filter((linha) => linha.id !== id);
  const novasLinhas = deleted === true ? outros : [...outros, depois];
  const paginaNova = montarProgressoDeLeitura({
    total,
    registros: novasLinhas.map(paraDominio),
  }).pagina;
  return conferirPagina(paginaNova, total, linhas[0]?.page ?? null, confirmed_rewind);
}

const paraImpedimento = (recusa: Recusa | null): Impedimento | null =>
  recusa && { code: recusa.motivo, message: recusa.mensagem };

export async function impedirNovaSerie(_contexto: Contexto, _id: Id, campos: Campos) {
  const { season_episodes, season, episode } = campos as EntradaSerie;
  return paraImpedimento(
    recusaDoEpisodio({
      temporadas: season_episodes,
      destino: { temporada: season, episodio: episode },
      anterior: null,
      confirmouVolta: false,
    }),
  );
}

export async function impedirNovoFilme(_contexto: Contexto, _id: Id, campos: Campos) {
  const { duration_minutes, initial_minute } = campos as EntradaFilme;
  return initial_minute === null
    ? null
    : paraImpedimento(
        recusaDoMinuto({
          duracao: duration_minutes,
          minuto: initial_minute,
          anterior: null,
          confirmouVolta: false,
        }),
      );
}

export async function impedirAssistido(contexto: Contexto, _id: Id, campos: Campos) {
  const { work_id, season, episode, minute, confirmed_rewind } = campos as EntradaAssistido;
  const obra = await obrasPresentes(contexto)
    .where("id", "=", work_id)
    .where("kind", "in", ["series", "film"])
    .select(["kind", "season_episodes", "duration_minutes"])
    .executeTakeFirst();
  // A medida tem de ser a do tipo da obra: minuto em série, ou episódio em filme, não existe.
  if (!obra || (obra.kind === "film") !== (minute !== null)) return inexistente;
  const anterior = await assistidos(contexto)
    .where("work_id", "=", work_id)
    .where("deleted_at", "is", null)
    .select(camposDoAssistido)
    .orderBy("entry_order", "desc")
    .limit(1)
    .executeTakeFirst();
  if (minute !== null) {
    return paraImpedimento(
      recusaDoMinuto({
        duracao: obra.duration_minutes as number,
        minuto: minute,
        anterior: anterior?.film_minute ?? null,
        confirmouVolta: confirmed_rewind,
      }),
    );
  }
  return paraImpedimento(
    recusaDoEpisodio({
      temporadas: obra.season_episodes ?? [],
      destino: { temporada: season as number, episodio: episode as number },
      anterior: anterior
        ? { temporada: anterior.season as number, episodio: anterior.episode as number }
        : null,
      confirmouVolta: confirmed_rewind,
    }),
  );
}

export async function impedirDesfazerAssistido(contexto: Contexto, id: Id) {
  const atual = await assistidos(contexto).where("id", "=", id).select("id").executeTakeFirst();
  return atual ? null : inexistente;
}

export async function impedirAlteracaoDeObra(contexto: Contexto, id: Id, campos: Campos) {
  const { season_episodes, duration_minutes, cover_id } = campos as AlteracaoDeObra;
  const obra = await obrasPresentes(contexto)
    .where("id", "=", id)
    .select("kind")
    .executeTakeFirst();
  if (!obra) return inexistente;
  if (cover_id !== undefined && obra.kind !== "book") {
    return { code: "invalido", message: "Capa só se escolhe em livro." };
  }
  if (
    (season_episodes !== undefined && obra.kind !== "series") ||
    (duration_minutes !== undefined && obra.kind !== "film")
  ) {
    return { code: "invalido", message: "Essa medida não é deste tipo de obra." };
  }
  if (season_episodes === undefined && duration_minutes === undefined) return null;
  const vistos = await assistidos(contexto)
    .where("work_id", "=", id)
    .where("deleted_at", "is", null)
    .select(["season", "episode", "film_minute"])
    .execute();
  return paraImpedimento(
    recusaDaNovaMedida({
      temporadas: season_episodes,
      duracao: duration_minutes,
      vistos: vistos.map((v) => ({
        temporada: v.season,
        episodio: v.episode,
        minuto: v.film_minute,
      })),
    }),
  );
}

export async function impedirExclusaoDeObra(contexto: Contexto, id: Id) {
  const obra = await todasAsObras(contexto).where("id", "=", id).select("id").executeTakeFirst();
  return obra ? null : inexistente;
}
