/**
 * Duas versões da mesma nota (ADR 0093). Quem chegou primeiro está na nota; o texto recusado é
 * um registro à parte, com identificador próprio, até a pessoa escolher. O que sobra da escolha
 * fica no mesmo registro por 30 dias.
 */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type {
  ComandoComImpedimento,
  Consulta,
  Contexto,
  Entidade,
  Impedimento,
  RegistroMudado,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  CODIGOS,
  CORPO_MAXIMO_DA_NOTA,
  escolhaDeVersao,
  LIMITES,
  notaPedida,
  novaVersaoDaNota,
  semEntrada,
} from "../contrato.ts";
import { lerDocumento, primeiraLinha } from "../dominio.ts";
import { nota, PRAZO_DAS_EXCLUIDAS } from "./entidade.ts";
import { TIPO_DA_VERSAO } from "./saida-de-versoes.ts";
import { notasDoTitular, tabelas, versoesDoTitular } from "./tabelas.ts";

const quando = (valor: Date | string) => instante(new Date(valor).toISOString());
/** Documento que não passa na conferência não é mostrado, como na nota. */
const legivel = (conteudo: string) => ("documento" in lerDocumento(conteudo) ? conteudo : null);

interface Escolha {
  escolha: "nota" | "recusada" | "duas";
  nota_vista: number | null;
  nova_nota_id: Id | null;
}

const lerVersao = (contexto: Contexto, id: Id) =>
  versoesDoTitular(contexto)
    .select(["version", "note_id", "title", "content", "written_channel", "resolved_at"])
    .where("id", "=", id)
    .executeTakeFirst();

const lerNota = (contexto: Contexto, id: string) =>
  notasDoTitular(contexto)
    .select([
      "id",
      "version",
      "title",
      "content",
      "notebook_id",
      "deleted_at",
      "changed_at",
      "changed_channel",
    ])
    .where("id", "=", id)
    .executeTakeFirst();

/** O registro que a escolha muda. Os campos não se comparam: vale a versão. */
const versao: Entidade = {
  tipo: TIPO_DA_VERSAO,
  async ler(contexto, id) {
    const linha = await versoesDoTitular(contexto)
      .select(["version", "changed_at", "changed_channel"])
      .where("id", "=", id)
      .executeTakeFirst();
    if (!linha) return null;
    return {
      versao: linha.version,
      campos: { escolha: null, nota_vista: null, nova_nota_id: null },
      alteradoEm: quando(linha.changed_at),
      canal: linha.changed_channel,
    };
  },
  async inserir(contexto, id, { versao: numero, campos, agora, canal }) {
    const { note_id, title, content } = campos as {
      note_id: Id;
      title: string;
      content: string;
    };
    await tabelas(contexto)
      .insertInto("note_versions")
      .values({
        owner_id: contexto.titular,
        id,
        version: numero,
        note_id,
        title,
        content,
        written_channel: canal,
        resolved_at: null,
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      })
      .execute();
  },
  async atualizar(contexto, id, { versao: numero, campos, agora, canal }) {
    // Sem escolha, é o aparelho que a guardou escrevendo mais nela.
    if (!("escolha" in campos)) {
      const { title, content } = campos as { title: string; content: string };
      await tabelas(contexto)
        .updateTable("note_versions")
        .set({
          title,
          content,
          written_channel: canal,
          version: numero,
          changed_at: agora,
          changed_channel: canal,
        })
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .execute();
      return;
    }
    const { escolha } = campos as unknown as Escolha;
    // Em duas notas não sobra nada: o texto já é uma nota, criada na mesma transação.
    if (escolha === "duas") {
      await tabelas(contexto)
        .deleteFrom("note_versions")
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .execute();
      return;
    }
    let sobra: { title: string; content: string; written_channel: typeof canal } | undefined;
    if (escolha === "recusada") {
      const linha = await lerVersao(contexto, id);
      const atual = linha && (await lerNota(contexto, linha.note_id));
      if (!linha || !atual) throw new Error("Escolha sem a versão ou sem a nota.");
      await nota.atualizar(contexto, atual.id as Id, {
        versao: atual.version + 1,
        campos: { title: linha.title, content: linha.content },
        agora,
        canal,
      });
      sobra = {
        title: atual.title,
        content: atual.content,
        written_channel: atual.changed_channel,
      };
    }
    await tabelas(contexto)
      .updateTable("note_versions")
      .set({
        ...sobra,
        resolved_at: agora,
        version: numero,
        changed_at: agora,
        changed_channel: canal,
      })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
  async remover() {
    throw new Error("Versão de nota se encerra pela escolha.");
  },
};

const notaExcluida: Impedimento = {
  code: CODIGOS.notaExcluida,
  message: "Esta nota foi excluída em outro lugar. Copie o texto antes de sair.",
};
const notaMudou: Impedimento = {
  code: CODIGOS.versaoAntiga,
  message: "A nota mudou enquanto você escolhia. Confira a mais recente e escolha de novo.",
};

/**
 * Um aparelho tem no máximo uma versão pendente por nota: o que se escreve depois da recusa
 * grava por cima dela, com o mesmo identificador, até a escolha.
 */
const guardarVersaoDaNota: ComandoComImpedimento = {
  operacao: "criar",
  regravavel: true,
  entidade: versao,
  capacidade: "notas.escrever",
  campos: novaVersaoDaNota,
  sigilosos: ["title", "content"],
  corpoMaximo: CORPO_MAXIMO_DA_NOTA,
  async impedimento(contexto, id, campos) {
    const guardada = await lerVersao(contexto, id);
    // Escolhida a versão, o texto novo é outra: quem escreve guarda com outro identificador.
    if (guardada && (guardada.resolved_at !== null || guardada.note_id !== campos.note_id)) {
      return notaMudou;
    }
    const conteudo = lerDocumento(campos.content as string);
    if ("motivo" in conteudo) {
      return conteudo.motivo === "grande"
        ? { code: CODIGOS.notaGrande, message: "A nota passou do limite." }
        : { code: CODIGOS.documentoInvalido, message: "Não foi possível guardar o texto." };
    }
    const atual = await lerNota(contexto, campos.note_id as Id);
    // Excluída, a versão ficaria onde a pessoa não vê: o texto continua no aparelho.
    return atual && atual.deleted_at === null ? null : notaExcluida;
  },
};

const escolherVersaoDaNota: ComandoComImpedimento = {
  operacao: "editar",
  entidade: versao,
  capacidade: "notas.escrever",
  campos: escolhaDeVersao,
  semJuncao: true,
  async impedimento(contexto, id, campos) {
    const { escolha, nota_vista, nova_nota_id } = campos as unknown as Escolha;
    const linha = await lerVersao(contexto, id);
    const atual = linha && (await lerNota(contexto, linha.note_id));
    if (!linha || !atual) return notaExcluida;
    if (escolha === "duas" && !nova_nota_id) {
      return { code: "invalido", message: "Confira os campos e tente de novo." };
    }
    // O que sobrou só volta como nota.
    if (linha.resolved_at !== null) return escolha === "duas" ? null : notaMudou;
    if (atual.deleted_at !== null) return notaExcluida;
    return atual.version === nota_vista ? null : notaMudou;
  },
  async junto(contexto, id, campos) {
    const { escolha, nova_nota_id } = campos as unknown as Escolha;
    if (escolha !== "duas" || !nova_nota_id) return null;
    const linha = await lerVersao(contexto, id);
    const atual = linha && (await lerNota(contexto, linha.note_id));
    if (!linha || !atual) return null;
    return {
      comando: "criarNota",
      entityId: nova_nota_id,
      changes: {
        title: { next: linha.title },
        content: { next: linha.content },
        notebook_id: { next: atual.notebook_id },
      },
    };
  },
  async tambemMudam(contexto, id, campos) {
    if (campos.escolha !== "recusada") return [];
    const linha = await lerVersao(contexto, id);
    const atual = linha && (await lerNota(contexto, linha.note_id));
    return atual ? [{ tipo: "nota", id: atual.id as Id, versao: atual.version + 1 }] : [];
  },
};

export const comandosDeVersao = { guardarVersaoDaNota, escolherVersaoDaNota };

/**
 * As versões das notas que vão sair da vista ou voltar. Elas não mudam, mas a cópia do Mac
 * precisa relê-las para guardar só o que ainda se vê.
 */
export async function versoesQueAcompanham(
  contexto: Contexto,
  notas: readonly Id[],
): Promise<RegistroMudado[]> {
  if (!notas.length) return [];
  const linhas = await versoesDoTitular(contexto)
    .select(["id", "version"])
    .where("note_id", "in", notas)
    .where("resolved_at", "is", null)
    .orderBy("id")
    .execute();
  return linhas.map((linha) => ({
    tipo: TIPO_DA_VERSAO,
    id: linha.id as Id,
    versao: linha.version,
  }));
}

const versoesDaNota: Consulta<{ id: string }, unknown> = {
  capacidade: "notas.ler",
  entrada: notaPedida,
  async carregar(contexto, { id }) {
    const atual = await lerNota(contexto, id);
    if (!atual || atual.deleted_at !== null) return { nota: null, items: [] };
    const linhas = await versoesDoTitular(contexto)
      .select(["id", "version", "title", "content", "written_channel", "created_at"])
      .where("note_id", "=", id)
      .where("resolved_at", "is", null)
      .orderBy("created_at")
      .orderBy("id")
      .limit(LIMITES.versoes)
      .execute();
    return {
      nota: {
        id: atual.id,
        version: atual.version,
        title: atual.title,
        content: legivel(atual.content),
        changed_at: quando(atual.changed_at),
        changed_channel: atual.changed_channel,
      },
      items: linhas.map((linha) => ({
        ...linha,
        content: legivel(linha.content),
        created_at: quando(linha.created_at),
      })),
    };
  },
  montar: (linhas) => linhas,
};

const sobrasDeVersoes: Consulta<Record<string, never>, unknown> = {
  capacidade: "notas.ler",
  entrada: semEntrada,
  async carregar(contexto) {
    const limite = new Date(
      Date.parse(contexto.agora) - PRAZO_DAS_EXCLUIDAS * 24 * 60 * 60 * 1000,
    ).toISOString();
    const linhas = await versoesDoTitular(contexto)
      .select(["id", "version", "title", "content", "resolved_at"])
      .where("resolved_at", ">", sql<Date>`${limite}`)
      .orderBy("resolved_at", "desc")
      .orderBy("id", "desc")
      .limit(LIMITES.lista)
      .execute();
    return {
      items: linhas.map(({ content, resolved_at, ...linha }) => {
        const lido = lerDocumento(content);
        return {
          ...linha,
          first_line: "documento" in lido ? primeiraLinha(lido.documento) : "",
          resolved_at: quando(resolved_at as Date | string),
        };
      }),
    };
  },
  montar: (linhas) => linhas,
};

export const consultasDeVersao = { versoesDaNota, sobrasDeVersoes };
