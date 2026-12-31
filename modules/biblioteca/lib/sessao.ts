/**
 * A leitura em andamento (ADR 0147). Fica na linha do livro, uma por pessoa, e o tempo é contado
 * pelo relógio do serviço: fechar o app não para nem zera nada. O fim vira um registro de leitura
 * comum, com o mesmo identificador da sessão.
 */

import type { Id } from "@app/base/identificadores";
import { type Instante, instante } from "@app/base/tempo";
import type { Canal, ComandoComImpedimento, Contexto, Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import {
  CODIGOS,
  descarteDeLeitura,
  type EntradaFimDeLeitura,
  type EntradaSessaoDeLeitura,
  fimDeLeitura,
  LIMITES,
  novaSessaoDeLeitura,
  pausaDeLeitura,
  retomadaDeLeitura,
} from "../contrato.ts";
import { montarProgressoDeLeitura } from "../dominio.ts";
import { comCapa } from "./capas.ts";
import { paraDominio } from "./leitura.ts";
import {
  ativos,
  camposDoLivro,
  camposDoRegistro,
  obras,
  obrasPresentes,
  tabelas,
} from "./tabelas.ts";

/** O que vai em `works.reading_session`. */
export interface SessaoGuardada {
  id: string;
  version: number;
  status: "andando" | "pausada";
  /** O tempo dos trechos já fechados. */
  accumulated_ms: number;
  /** O último toque: o começo do trecho em curso, ou a hora da pausa. */
  marked_at: string;
  changed_at: string;
  channel: Canal;
}

const MINUTO = 60_000;
/** Até onde o começo informado por um pedido atrasado pode voltar. */
const ATRASO_MAXIMO = 24 * 60 * MINUTO;

/** A hora do toque, sem passar do presente nem voltar antes do que já está marcado. */
function horaDoToque(at: string | undefined, desde: number, agora: Instante): string {
  const presente = Date.parse(agora);
  const informada = at === undefined ? presente : Date.parse(at);
  return new Date(Math.max(desde, Math.min(informada, presente))).toISOString();
}

const tempoAte = (
  sessao: Pick<SessaoGuardada, "status" | "accumulated_ms" | "marked_at">,
  quando: string,
) =>
  sessao.accumulated_ms +
  (sessao.status === "andando" ? Date.parse(quando) - Date.parse(sessao.marked_at) : 0);

const daSessao = (contexto: Contexto, id: Id) =>
  obras(contexto).where(sql<string>`reading_session->>'id'`, "=", id);

async function gravar(contexto: Contexto, obra: string, sessao: SessaoGuardada | null) {
  await tabelas(contexto)
    .updateTable("works")
    .set({ reading_session: sessao && JSON.stringify(sessao) })
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", obra)
    .execute();
}

const sessaoDeLeitura: Entidade = {
  tipo: "sessao_de_leitura",
  async ler(contexto, id) {
    const linha = await daSessao(contexto, id).select(["id", "reading_session"]).executeTakeFirst();
    const sessao = linha?.reading_session;
    if (!linha || !sessao) return null;
    return {
      versao: sessao.version,
      canal: sessao.channel,
      alteradoEm: instante(sessao.changed_at),
      campos: {
        work_id: linha.id,
        status: sessao.status,
        accumulated_ms: sessao.accumulated_ms,
        marked_at: sessao.marked_at,
      },
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    const { work_id, at } = campos as EntradaSessaoDeLeitura;
    // A versão anterior a esta exclui livro sem conhecer a coluna: o que ela deixou sai daqui.
    await tabelas(contexto)
      .updateTable("works")
      .set({ reading_session: null })
      .where("owner_id", "=", contexto.titular)
      .where("deleted_at", "is not", null)
      .where("reading_session", "is not", null)
      .execute();
    await gravar(contexto, work_id, {
      id,
      version: versao,
      status: "andando",
      accumulated_ms: 0,
      marked_at: horaDoToque(at, Date.parse(agora) - ATRASO_MAXIMO, agora),
      changed_at: agora,
      channel: canal,
    });
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    const linha = await daSessao(contexto, id)
      .select(["id", "reading_session"])
      .executeTakeFirstOrThrow();
    const sessao = linha.reading_session as SessaoGuardada;
    const { status, at } = campos as {
      status: SessaoGuardada["status"] | "concluida" | "descartada";
      at?: string;
    };
    if (status === "concluida" || status === "descartada") {
      await gravar(contexto, linha.id, null);
      return;
    }
    const quando = horaDoToque(at, Date.parse(sessao.marked_at), agora);
    await gravar(contexto, linha.id, {
      ...sessao,
      status,
      version: versao,
      accumulated_ms: tempoAte(sessao, quando),
      marked_at: quando,
      changed_at: agora,
      channel: canal,
    });
  },
  async remover() {
    throw new Error("A leitura em andamento sai pelo descarte.");
  },
};

/** Pausar só o que está andando, e retomar só o que está parado. */
const partindoDe =
  (status: SessaoGuardada["status"], mensagem: string) => async (contexto: Contexto, id: Id) => {
    const linha = await daSessao(contexto, id).select("reading_session").executeTakeFirst();
    return linha?.reading_session?.status === status
      ? null
      : { code: "invalido", message: mensagem };
  };

async function carregarSessao(contexto: Contexto) {
  const livro = await obras(contexto)
    .where("reading_session", "is not", null)
    .select([...camposDoLivro, "reading_session"])
    .executeTakeFirst();
  const linhas = livro
    ? await ativos(contexto).where("work_id", "=", livro.id).select(camposDoRegistro).execute()
    : [];
  return { livro, registros: linhas.map(paraDominio), agora: contexto.agora };
}

function montarSessao({ livro, registros, agora }: Awaited<ReturnType<typeof carregarSessao>>) {
  if (!livro?.reading_session) return { sessao: null, agora };
  const { reading_session: sessao, id, version: _, edition: __, ...dados } = comCapa(livro);
  return {
    agora,
    sessao: {
      ...dados,
      id: sessao.id,
      version: sessao.version,
      work_id: id,
      page: montarProgressoDeLeitura({ total: livro.page_count, registros }).pagina,
      status: sessao.status,
      accumulated_ms: sessao.accumulated_ms,
      started_at: sessao.status === "andando" ? sessao.marked_at : null,
    },
  };
}

export function criarSessaoDeLeitura(ler: string, escrever: string) {
  // Só o aplicativo: o cronômetro é de quem está lendo, não de quem se ligou a ele.
  const reservado = { soNoAplicativo: true, capacidadeDoAplicativo: escrever } as const;
  const mudanca = {
    ...reservado,
    operacao: "editar",
    entidade: sessaoDeLeitura,
    // A sessão não se junta por campo: quem viu uma versão antiga lê de novo.
    semJuncao: true,
  } as const;

  const iniciarSessaoDeLeitura: ComandoComImpedimento = {
    ...reservado,
    operacao: "criar",
    entidade: sessaoDeLeitura,
    campos: novaSessaoDeLeitura,
    async impedimento(contexto, _id, campos) {
      const { work_id } = campos as EntradaSessaoDeLeitura;
      if (!(await obras(contexto).select("id").where("id", "=", work_id).executeTakeFirst())) {
        return { code: "nao_encontrado", message: "Registro não encontrado." };
      }
      const aberta = await obrasPresentes(contexto)
        .where("reading_session", "is not", null)
        .select("id")
        .executeTakeFirst();
      return aberta
        ? {
            code: CODIGOS.leituraEmAndamento,
            message: "Já há uma leitura em andamento. Termine ou descarte antes de começar outra.",
          }
        : null;
    },
  };
  const pausarSessaoDeLeitura: ComandoComImpedimento = {
    ...mudanca,
    campos: pausaDeLeitura,
    impedimento: partindoDe("andando", "Esta leitura já está pausada."),
  };
  const retomarSessaoDeLeitura: ComandoComImpedimento = {
    ...mudanca,
    campos: retomadaDeLeitura,
    impedimento: partindoDe("pausada", "Esta leitura já está andando."),
  };
  const encerrarSessaoDeLeitura: ComandoComImpedimento = {
    ...mudanca,
    campos: fimDeLeitura,
    // O registro nasce na mesma transação: recusada a página, a leitura continua aberta.
    async junto(contexto, id, campos, atual) {
      const { page, minutes, confirmed_rewind, at } = campos as EntradaFimDeLeitura;
      const sessao = atual.campos as unknown as SessaoGuardada & { work_id: string };
      const quando = horaDoToque(at, Date.parse(sessao.marked_at), contexto.agora);
      const contados = Math.round(tempoAte(sessao, quando) / MINUTO);
      return {
        comando: "registrarLeitura",
        entityId: id,
        changes: {
          work_id: { next: sessao.work_id },
          page: { next: page },
          minutes: { next: minutes ?? Math.min(LIMITES.medida, Math.max(1, contados)) },
          confirmed_rewind: { next: confirmed_rewind },
        },
      };
    },
  };
  const descartarSessaoDeLeitura: ComandoComImpedimento = {
    ...mudanca,
    campos: descarteDeLeitura,
  };

  return {
    comandos: {
      iniciarSessaoDeLeitura,
      pausarSessaoDeLeitura,
      retomarSessaoDeLeitura,
      encerrarSessaoDeLeitura,
      descartarSessaoDeLeitura,
    },
    consultas: {
      sessaoDeLeitura: {
        soNoAplicativo: true as const,
        capacidadeDoAplicativo: ler,
        entrada: z.strictObject({}),
        carregar: carregarSessao,
        montar: montarSessao,
      },
    },
  };
}
