import { instante } from "@app/base/tempo";
import {
  calendarioPodeFornecerTranscricao,
  calendariosParaTranscricao,
} from "@app/conexoes/servidor";
import type { ComandoComImpedimento, Consulta, Contexto, Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import type { FonteDeOcorrenciasDeTranscricao } from "./fontes-de-calendario.ts";

export type AoAlterarRegra = (contexto: Contexto, calendario: string) => Promise<void>;

/** O comando comum toma a trava do titular antes de ler ou alterar a regra. */
export function comandosDeCalendario(aoAlterarRegra?: AoAlterarRegra) {
  const entidade: Entidade = {
    tipo: "regraDeTranscricaoPorCalendario",
    async ler({ banco, titular }, id) {
      const { rows } = await sql<{
        enabled: boolean;
        version: number;
        changed_at: Date;
        changed_channel: "web" | "mac";
      }>`SELECT enabled, version, changed_at, changed_channel FROM meeting_calendar_rules
          WHERE owner_id = ${titular} AND id = ${id} FOR UPDATE`.execute(banco);
      const linha = rows[0];
      return linha
        ? {
            versao: linha.version,
            campos: { enabled: linha.enabled },
            alteradoEm: instante(linha.changed_at.toISOString()),
            canal: linha.changed_channel,
          }
        : null;
    },
    async inserir(contexto, id, { campos, agora, canal }) {
      await sql`INSERT INTO meeting_calendar_rules (owner_id,id,calendar_id,enabled,version,changed_at,changed_channel)
        VALUES (${contexto.titular},${id},${campos.calendar_id},${campos.enabled},1,${agora},${canal})`.execute(
        contexto.banco,
      );
      if (campos.enabled === true && typeof campos.calendar_id === "string")
        await aoAlterarRegra?.(contexto, campos.calendar_id);
    },
    async atualizar(contexto, id, { campos, versao, agora, canal }) {
      const { rows } = await sql<{ calendar_id: string }>`UPDATE meeting_calendar_rules
        SET enabled = ${campos.enabled}, version = ${versao}, changed_at = ${agora}, changed_channel = ${canal}
        WHERE owner_id = ${contexto.titular} AND id = ${id} RETURNING calendar_id`.execute(
        contexto.banco,
      );
      const calendario = rows[0]?.calendar_id;
      if (calendario) await aoAlterarRegra?.(contexto, calendario);
    },
    async remover() {
      throw new Error("A regra é desligada ou removida com o calendário.");
    },
  };
  const criar: ComandoComImpedimento = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "conta.escrever",
    operacao: "criar",
    entidade,
    campos: z.strictObject({ calendar_id: z.uuid(), enabled: z.boolean() }),
    async impedimento(contexto, _id, campos) {
      const calendario = z.uuid().parse(campos.calendar_id);
      if (!(await calendarioPodeFornecerTranscricao(contexto, calendario)))
        return { code: "nao_encontrado", message: "Calendário não encontrado." };
      const { rows } =
        await sql`SELECT 1 FROM meeting_calendar_rules WHERE owner_id = ${contexto.titular} AND calendar_id = ${calendario}`.execute(
          contexto.banco,
        );
      return rows.length
        ? { code: "invalido", message: "Este calendário já tem uma regra." }
        : null;
    },
  };
  const alterar: ComandoComImpedimento = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "conta.escrever",
    operacao: "editar",
    entidade,
    campos: z.strictObject({ enabled: z.boolean() }),
    semJuncao: true,
  };
  return { criarRegraDeTranscricao: criar, alterarRegraDeTranscricao: alterar };
}

export function consultaDeRegrasDeTranscricao(
  fonte?: FonteDeOcorrenciasDeTranscricao,
): Consulta<object, unknown[]> {
  return {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "agenda.detalhes",
    entrada: z.strictObject({}),
    async carregar(contexto) {
      const calendarios = await calendariosParaTranscricao(contexto);
      const { rows } = await sql<{
        id: string;
        calendar_id: string;
        enabled: boolean;
        version: number;
      }>`
      SELECT id, calendar_id, enabled, version FROM meeting_calendar_rules WHERE owner_id = ${contexto.titular}`.execute(
        contexto.banco,
      );
      const ativas = rows.filter((regra) => regra.enabled).map((regra) => regra.calendar_id);
      const proximas =
        fonte && ativas.length
          ? await fonte.ocorrencias(contexto, {
              desde: contexto.agora,
              ate: new Date(Date.parse(contexto.agora) + 24 * 60 * 60 * 1000).toISOString(),
              calendarios: ativas,
            })
          : [];
      return calendarios.map((calendario) => {
        const proxima = proximas.find((item) => item.calendario === calendario.id);
        return {
          calendar_id: calendario.id,
          name: calendario.name,
          rule: rows.find((regra) => regra.calendar_id === calendario.id) ?? null,
          next: proxima ? { title: proxima.titulo, starts_at: proxima.inicio } : null,
        };
      });
    },
    montar: (calendarios) => ({ calendars: calendarios }),
  };
}
