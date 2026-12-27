import type { Id } from "@app/base/identificadores";
import type { Campos, Contexto, Impedimento } from "@app/servidor/modulo";
import { CODIGOS, type EntradaLeitura, type EntradaLivro } from "../contrato.ts";
import { montarProgressoDeLeitura, recusaDoRegistro } from "../dominio.ts";
import { paraDominio } from "./leitura.ts";
import { ativos, camposDoRegistro, obras, registros } from "./tabelas.ts";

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
  const total = (
    await obras(contexto)
      .where("id", "=", atual.work_id)
      .select("page_count")
      .executeTakeFirstOrThrow()
  ).page_count;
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
