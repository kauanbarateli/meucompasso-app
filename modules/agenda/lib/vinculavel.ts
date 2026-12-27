/**
 * O compromisso próprio como registro que se liga a outro (ADR 0099). Reserva de tempo não entra:
 * ela é da tarefa, e a tarefa tem a própria ligação.
 */
import type { Id } from "@app/base/identificadores";
import type { RegistroVinculado, TipoVinculavel } from "@app/servidor/modulo";
import { type Kysely, sql } from "kysely";
import { TIPO_VINCULAVEL } from "../contrato.ts";

interface Tabelas {
  agenda_events: {
    owner_id: string;
    id: string;
    definition: { title: string; schedule: { date: string }; recurrence?: object | null };
    changed_at: Date | string;
    deleted_at: Date | string | null;
  };
}

const compromissos = (banco: unknown, titular: string) =>
  (banco as Kysely<Tabelas>)
    .selectFrom("agenda_events")
    .where("owner_id", "=", titular)
    .where(sql<boolean>`NOT (definition ? 'task_id')`);

type Definicao = Tabelas["agenda_events"]["definition"];

const quando = ({ schedule, recurrence }: Definicao) =>
  recurrence ? "Repete" : schedule.date.split("-").reverse().join("/");

export const compromissoVinculavel: TipoVinculavel = {
  ...TIPO_VINCULAVEL,
  async listar({ banco, titular }, limite) {
    const linhas = await compromissos(banco, titular)
      .select(["id", "definition"])
      .where("deleted_at", "is", null)
      .orderBy("changed_at", "desc")
      .orderBy("id")
      .limit(limite)
      .execute();
    return linhas.map(({ id, definition }) => ({
      id: id as Id,
      titulo: definition.title,
      situacao: quando(definition),
    }));
  },
  async ler({ banco, titular }, ids) {
    if (!ids.length) return new Map();
    const linhas = await compromissos(banco, titular)
      .select(["id", "definition", "deleted_at"])
      .where("id", "in", ids)
      .execute();
    return new Map(
      linhas.map(({ id, definition, deleted_at }): [Id, RegistroVinculado] => [
        id as Id,
        deleted_at
          ? { indisponivel: "excluido" }
          : {
              titulo: definition.title,
              situacao: quando(definition),
              destino: `/agenda?semana=${definition.schedule.date}`,
            },
      ]),
    );
  },
};
