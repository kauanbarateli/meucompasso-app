/**
 * A leitura em andamento (ADR 0147). Fica na linha do livro, uma por pessoa, e o tempo é contado
 * pelo relógio do serviço: fechar o app não para nem zera nada. O fim vira um registro de leitura
 * comum, com o mesmo identificador da sessão.
 */

import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type {
  ComandoComImpedimento,
  Contexto,
  Entidade,
  Impedimento,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import {
  descarteDeLeitura,
  type EntradaFimDeLeitura,
  type EntradaSessaoDeLeitura,
  fimDeLeitura,
  novaSessaoDeLeitura,
  pausaDeLeitura,
  retomadaDeLeitura,
} from "../contrato.ts";
import {
  ATRASO_MAXIMO,
  horaDoToque,
  INEXISTENTE,
  minutosDaSessao,
  montarSessao,
  paraDominio,
  RECUSAS_DE_SESSAO,
  tempoAte,
} from "./montagem.ts";
import {
  ativos,
  camposDoLivro,
  camposDoRegistro,
  obras,
  obrasPresentes,
  type SessaoGuardada,
  tabelas,
} from "./tabelas.ts";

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
  (status: SessaoGuardada["status"], recusa: Impedimento) =>
  async (contexto: Contexto, id: Id) => {
    const linha = await daSessao(contexto, id).select("reading_session").executeTakeFirst();
    return linha?.reading_session?.status === status ? null : recusa;
  };

async function carregarSessao(contexto: Contexto) {
  const linha = await obras(contexto)
    .where("reading_session", "is not", null)
    .select([...camposDoLivro, "reading_session"])
    .executeTakeFirst();
  if (!linha) return { livro: null, sessao: null, registros: [], agora: contexto.agora };
  const { reading_session: sessao, ...livro } = linha;
  const linhas = await ativos(contexto)
    .where("work_id", "=", livro.id)
    .select(camposDoRegistro)
    .execute();
  return { livro, sessao, registros: linhas.map(paraDominio), agora: contexto.agora };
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
    // Uma leitura por pessoa: a trava forte da conta põe em fila dois começos juntos, e o
    // segundo já encontra o primeiro.
    escreveNaConta: true,
    async impedimento(contexto, _id, campos) {
      const { work_id } = campos as EntradaSessaoDeLeitura;
      if (!(await obras(contexto).select("id").where("id", "=", work_id).executeTakeFirst())) {
        return INEXISTENTE;
      }
      const aberta = await obrasPresentes(contexto)
        .where("reading_session", "is not", null)
        .select("id")
        .executeTakeFirst();
      return aberta ? RECUSAS_DE_SESSAO.emAndamento : null;
    },
  };
  const pausarSessaoDeLeitura: ComandoComImpedimento = {
    ...mudanca,
    campos: pausaDeLeitura,
    impedimento: partindoDe("andando", RECUSAS_DE_SESSAO.jaPausada),
  };
  const retomarSessaoDeLeitura: ComandoComImpedimento = {
    ...mudanca,
    campos: retomadaDeLeitura,
    impedimento: partindoDe("pausada", RECUSAS_DE_SESSAO.jaAndando),
  };
  const encerrarSessaoDeLeitura: ComandoComImpedimento = {
    ...mudanca,
    campos: fimDeLeitura,
    // O registro nasce na mesma transação: recusada a página, a leitura continua aberta.
    async junto(contexto, id, campos, atual) {
      const { page, minutes, confirmed_rewind, at } = campos as EntradaFimDeLeitura;
      const sessao = atual.campos as unknown as SessaoGuardada & { work_id: string };
      const contados = minutosDaSessao(sessao, at, contexto.agora);
      return {
        comando: "registrarLeitura",
        entityId: id,
        changes: {
          work_id: { next: sessao.work_id },
          page: { next: page },
          minutes: { next: minutes ?? contados },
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
