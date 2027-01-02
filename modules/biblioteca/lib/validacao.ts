import type { Id } from "@app/base/identificadores";
import type { Campos, Contexto, Impedimento } from "@app/servidor/modulo";
import {
  type AlteracaoDeObra,
  type EntradaAssistido,
  type EntradaFilme,
  type EntradaLeitura,
  type EntradaLivro,
  type EntradaSerie,
} from "../contrato.ts";
import { type Recusa, recusaDaNovaMedida, recusaDoEpisodio, recusaDoMinuto } from "./assistir.ts";
import {
  aplicarMudancaNaLeitura,
  conferirPagina,
  INEXISTENTE,
  type MudancaNaLeitura,
  RECUSAS_DE_OBRA,
  recusaDaPaginaDepois,
  semMedida,
} from "./montagem.ts";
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
  if (!livro) return INEXISTENTE;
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
  if (!atual) return INEXISTENTE;
  const mudanca = campos as MudancaNaLeitura;
  const aplicada = aplicarMudancaNaLeitura(atual, mudanca);
  if (!aplicada.depois) return aplicada.recusa;
  const { depois } = aplicada;
  const obra = await obras(contexto)
    .where("id", "=", atual.work_id)
    .select("page_count")
    .executeTakeFirst();
  if (!obra) return INEXISTENTE;
  const total = obra.page_count;
  const recusa = semMedida(depois) ?? conferirPagina(depois.page, total, null, true);
  if (recusa) return recusa;
  const linhas = await ativos(contexto)
    .where("work_id", "=", atual.work_id)
    .where("page", "is not", null)
    .select(camposDoRegistro)
    .orderBy("read_on", "desc")
    .orderBy("entry_order", "desc")
    .limit(2)
    .execute();
  return recusaDaPaginaDepois(depois, linhas, {
    total,
    excluindo: mudanca.deleted === true,
    confirmou: mudanca.confirmed_rewind ?? false,
  });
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
  if (!obra || (obra.kind === "film") !== (minute !== null)) return INEXISTENTE;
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
  return atual ? null : INEXISTENTE;
}

export async function impedirAlteracaoDeObra(contexto: Contexto, id: Id, campos: Campos) {
  const { season_episodes, duration_minutes, cover_id } = campos as AlteracaoDeObra;
  const obra = await obrasPresentes(contexto)
    .where("id", "=", id)
    .select("kind")
    .executeTakeFirst();
  if (!obra) return INEXISTENTE;
  if (cover_id !== undefined && obra.kind !== "book") return RECUSAS_DE_OBRA.capaSoEmLivro;
  if (
    (season_episodes !== undefined && obra.kind !== "series") ||
    (duration_minutes !== undefined && obra.kind !== "film")
  ) {
    return RECUSAS_DE_OBRA.medidaDeOutroTipo;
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
  return obra ? null : INEXISTENTE;
}
