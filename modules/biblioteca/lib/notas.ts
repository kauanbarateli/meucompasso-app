/**
 * A nota ligada a uma obra (MC17-01, ADR 0102). A posição mora aqui, porque é da obra; a nota é de
 * outro módulo, e dela chegam só título e endereço, pela porta de vinculáveis.
 */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type {
  Campos,
  ComandoComImpedimento,
  Consulta,
  Contexto,
  Entidade,
  Impedimento,
  RegistroMudado,
  TipoVinculavel,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import {
  CODIGOS,
  type EntradaNotaDaObra,
  LIMITES,
  type NotasDasObras,
  novaNotaDaObra,
  religacaoDeNota,
} from "../contrato.ts";
import { recusaDaReferencia } from "./referencia.ts";
import { obrasPresentes, tabelas, todasAsNotasDeObras } from "./tabelas.ts";

/** As notas que este titular alcança agora, ou nada. Quem monta o serviço é quem entrega. */
export type PortaDeNotas = (titular: Id) => TipoVinculavel | undefined;

const TIPO = "nota_da_obra";
const momento = (quando: Date | string) => instante(new Date(quando).toISOString());
/** Reservado ao aplicativo: a leitura traz títulos de Notas. */
const reservado = (capacidadeDoAplicativo: string) =>
  ({ soNoAplicativo: true, capacidadeDoAplicativo }) as const;

const recusas = {
  obra: { code: "nao_encontrado", message: "Registro não encontrado." },
  // De outra conta, inexistente ou excluída: a mesma resposta.
  nota: { code: CODIGOS.notaIndisponivel, message: "Esta nota não está disponível." },
  repetida: { code: CODIGOS.notaJaLigada, message: "Esta nota já está nesta obra." },
} satisfies Record<string, Impedimento>;

const guardado = (contexto: Contexto, id: Id) =>
  todasAsNotasDeObras(contexto)
    .select([
      "version",
      "work_id",
      "note_id",
      "removed_at",
      "removed_with_work",
      "changed_at",
      "changed_channel",
    ])
    .where("id", "=", id)
    .executeTakeFirst();

const obraPresente = (contexto: Contexto, id: string) =>
  obrasPresentes(contexto)
    .select(["kind", "page_count", "season_episodes"])
    .where("id", "=", id)
    .executeTakeFirst();

/** A nota já ligada a esta obra, se houver. */
const ocupado = (contexto: Contexto, obra: string, nota: string) =>
  todasAsNotasDeObras(contexto)
    .select("id")
    .where("work_id", "=", obra)
    .where("note_id", "=", nota)
    .where("removed_at", "is", null)
    .executeTakeFirst();

const notaDaObra: Entidade = {
  tipo: TIPO,
  async ler(contexto, id) {
    const lido = await guardado(contexto, id);
    if (!lido || lido.removed_at) return null;
    return {
      versao: lido.version,
      campos: {},
      alteradoEm: momento(lido.changed_at),
      canal: lido.changed_channel,
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    await tabelas(contexto)
      .insertInto("work_notes")
      .values({
        ...(campos as EntradaNotaDaObra),
        id,
        owner_id: contexto.titular,
        version: versao,
        removed_at: null,
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      })
      .execute();
  },
  async atualizar() {
    throw new Error("O vínculo não se edita: ele se desliga e se liga de novo.");
  },
  // Só a ligação sai. A nota e a obra não são tocadas.
  async remover(contexto, id) {
    await tabelas(contexto)
      .updateTable("work_notes")
      .set({ removed_at: contexto.agora, version: sql<number>`version + 1` })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .where("removed_at", "is", null)
      .execute();
  },
};

/** O que a pessoa desligou e ainda pode religar. O que saiu com a obra volta só com ela. */
const notaDesligada: Entidade = {
  ...notaDaObra,
  async ler(contexto, id) {
    const lido = await guardado(contexto, id);
    if (!lido || lido.removed_with_work) return null;
    return {
      versao: lido.version,
      campos: { removed: lido.removed_at !== null },
      alteradoEm: momento(lido.changed_at),
      canal: lido.changed_channel,
    };
  },
  async atualizar(contexto, id, { versao, agora, canal }) {
    await tabelas(contexto)
      .updateTable("work_notes")
      .set({ removed_at: null, version: versao, changed_at: agora, changed_channel: canal })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
};

/** Os vínculos que mudam quando a obra sai ou volta, na versão em que ficam, para o diário. */
export async function mudancasComAObra(
  contexto: Contexto,
  obra: Id,
  saindo: boolean,
): Promise<RegistroMudado[]> {
  const base = todasAsNotasDeObras(contexto).select(["id", "version"]).where("work_id", "=", obra);
  const linhas = await (saindo
    ? base.where("removed_at", "is", null)
    : base.where("removed_with_work", "=", true)
  ).execute();
  return linhas.map(({ id, version }) => ({ tipo: TIPO, id: id as Id, versao: version + 1 }));
}

/** A obra excluída solta as notas dela; desfeita a exclusão, elas voltam. A nota não é tocada. */
export async function acompanharAObra(contexto: Contexto, obra: Id, saindo: boolean) {
  const base = tabelas(contexto)
    .updateTable("work_notes")
    .set({
      removed_at: saindo ? contexto.agora : null,
      removed_with_work: saindo,
      changed_at: contexto.agora,
      version: sql<number>`version + 1`,
    })
    .where("owner_id", "=", contexto.titular)
    .where("work_id", "=", obra);
  await (saindo
    ? base.where("removed_at", "is", null)
    : base.where("removed_with_work", "=", true)
  ).execute();
}

/** Os vínculos de uma obra que vai ser apagada, para o diário contar à cópia o que saiu. */
export async function vinculosDaObra(contexto: Contexto, obra: Id): Promise<RegistroMudado[]> {
  const linhas = await todasAsNotasDeObras(contexto)
    .select(["id", "version"])
    .where("work_id", "=", obra)
    .execute();
  return linhas.map(({ id, version }) => ({ tipo: TIPO, id: id as Id, versao: version }));
}

export async function apagarVinculosDaObra(contexto: Contexto, obra: Id) {
  await tabelas(contexto)
    .deleteFrom("work_notes")
    .where("owner_id", "=", contexto.titular)
    .where("work_id", "=", obra)
    .execute();
}

/** O que passou do prazo: desligado pela pessoa, ou de obra que vai ser apagada de vez. */
export async function apagarVinculosVencidos(
  contexto: Contexto,
  ate: string,
): Promise<RegistroMudado[]> {
  const linhas = await tabelas(contexto)
    .deleteFrom("work_notes")
    .where("owner_id", "=", contexto.titular)
    .where((e) =>
      e.or([
        e.and([e("removed_with_work", "=", false), e("removed_at", "<", sql<Date>`${ate}`)]),
        e(
          "work_id",
          "in",
          e
            .selectFrom("works")
            .select("works.id")
            .where("works.owner_id", "=", contexto.titular)
            .where("works.deleted_at", "<", sql<Date>`${ate}`),
        ),
      ]),
    )
    .returning(["id", "version"])
    .execute();
  return linhas.map(({ id, version }) => ({ tipo: TIPO, id: id as Id, versao: version }));
}

export function criarNotasDasObras(porta: PortaDeNotas, ler: string, escrever: string) {
  const ligarNotaAObra: ComandoComImpedimento = {
    ...reservado(escrever),
    acaoUtil: true,
    operacao: "criar",
    entidade: notaDaObra,
    campos: novaNotaDaObra,
    async impedimento(contexto: Contexto, _id: Id, campos: Campos) {
      const { work_id, note_id, ...referencia } = campos as EntradaNotaDaObra;
      const obra = await obraPresente(contexto, work_id);
      if (!obra) return recusas.obra;
      const nota = note_id as Id;
      const lida = (await porta(contexto.titular)?.ler(contexto, [nota]))?.get(nota);
      if (!lida || "indisponivel" in lida) return recusas.nota;
      const motivo = recusaDaReferencia(obra, referencia);
      if (motivo) return { code: CODIGOS.referencia, message: motivo };
      return (await ocupado(contexto, work_id, note_id)) ? recusas.repetida : null;
    },
  };

  const desligarNotaDaObra: ComandoComImpedimento = {
    ...reservado(escrever),
    operacao: "excluir",
    entidade: notaDaObra,
  };

  const religarNotaAObra: ComandoComImpedimento = {
    ...reservado(escrever),
    operacao: "editar",
    entidade: notaDesligada,
    campos: religacaoDeNota,
    async impedimento(contexto: Contexto, id: Id) {
      const lido = await guardado(contexto, id);
      if (!lido || !(await obraPresente(contexto, lido.work_id))) return recusas.obra;
      const outro = await ocupado(contexto, lido.work_id, lido.note_id);
      return outro && outro.id !== id ? recusas.repetida : null;
    },
  };

  const notasDasObras: Consulta<Record<string, never>, NotasDasObras> = {
    ...reservado(ler),
    entrada: z.strictObject({}),
    async carregar(contexto) {
      const notas = porta(contexto.titular);
      if (!notas) return { ligacoes: [], disponiveis: null };
      const obras = new Map(
        (await obrasPresentes(contexto).select(["id", "kind", "title"]).execute()).map((obra) => [
          obra.id,
          obra,
        ]),
      );
      const linhas = await todasAsNotasDeObras(contexto)
        .select(["id", "version", "work_id", "note_id", "chapter", "page", "season", "episode"])
        .where("removed_at", "is", null)
        .orderBy("created_at", "desc")
        .orderBy("id", "desc")
        .limit(LIMITES.ligacoes)
        .execute();
      const lidas = await notas.ler(
        contexto,
        linhas.map(({ note_id }) => note_id as Id),
      );
      return {
        ligacoes: linhas.flatMap(({ work_id, note_id, ...ligacao }) => {
          const obra = obras.get(work_id);
          const nota = lidas.get(note_id as Id);
          // A nota excluída some daqui e volta se for restaurada: o vínculo fica guardado.
          if (!obra || !nota || "indisponivel" in nota) return [];
          return [
            {
              ...ligacao,
              obra: { id: work_id, tipo: obra.kind, titulo: obra.title },
              nota: { id: note_id, titulo: nota.titulo, destino: nota.destino },
            },
          ];
        }),
        disponiveis: (await notas.listar(contexto, LIMITES.notasParaLigar)).map(
          ({ id, titulo }) => ({ id, titulo }),
        ),
      };
    },
    montar: (lidos) => lidos,
  };

  return {
    comandos: { ligarNotaAObra, desligarNotaDaObra, religarNotaAObra },
    consultas: { notasDasObras },
  };
}
