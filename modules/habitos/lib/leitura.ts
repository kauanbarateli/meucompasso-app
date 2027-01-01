import type { Id } from "@app/base/identificadores";
import type { DiaCivil } from "@app/base/tempo";
import type { Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";
import type { HabitoGuardado, IconeDoHabito } from "../dominio.ts";
import { MOTIVOS, tabelas } from "./tabelas.ts";

/**
 * Os hábitos do titular como o domínio os lê: um só, ou todos. Sempre filtrado pelo titular; a
 * política do banco é a segunda barreira.
 */
export async function habitosDoTitular(contexto: Contexto, id?: Id): Promise<HabitoGuardado[]> {
  const banco = tabelas(contexto);
  const { titular } = contexto;
  // Dia civil sai como texto: o driver o transformaria em instante no fuso da máquina.
  const habitos = await banco
    .selectFrom("habits")
    .select(["id", "version", "name", "icon", sql<DiaCivil>`started_on::text`.as("started_on")])
    .where("owner_id", "=", titular)
    .$if(id !== undefined, (consulta) => consulta.where("id", "=", id as Id))
    .orderBy("id")
    .execute();
  if (!habitos.length) return [];

  const metas = await banco
    .selectFrom("habit_goals")
    .select([
      "habit_id",
      "weekly_target",
      "week_days",
      sql<DiaCivil>`effective_from::text`.as("desde"),
    ])
    .where("owner_id", "=", titular)
    .$if(id !== undefined, (consulta) => consulta.where("habit_id", "=", id as Id))
    .execute();
  const marcas = await banco
    .selectFrom("habit_marks")
    .select(["habit_id", sql<DiaCivil>`marked_on::text`.as("dia")])
    .where("owner_id", "=", titular)
    .$if(id !== undefined, (consulta) => consulta.where("habit_id", "=", id as Id))
    .execute();
  const estudo = await banco
    .selectFrom("habit_contributions")
    .select(["habit_id", sql<DiaCivil>`day::text`.as("dia")])
    .distinct()
    .where("owner_id", "=", titular)
    .$if(id !== undefined, (consulta) => consulta.where("habit_id", "=", id as Id))
    .execute();
  const paradas = await banco
    .selectFrom("habit_pauses")
    .select([
      "habit_id",
      "reason",
      sql<DiaCivil>`starts_on::text`.as("de"),
      sql<DiaCivil | null>`resumes_on::text`.as("ate"),
    ])
    .where("owner_id", "=", titular)
    .$if(id !== undefined, (consulta) => consulta.where("habit_id", "=", id as Id))
    .execute();

  return habitos.map((habito) => {
    const estudados = estudo.filter((linha) => linha.habit_id === habito.id).map(({ dia }) => dia);
    return {
      id: habito.id as Id,
      version: habito.version,
      nome: habito.name,
      icone: habito.icon as IconeDoHabito,
      inicio: habito.started_on,
      metas: metas
        .filter((meta) => meta.habit_id === habito.id)
        .map((meta) => ({
          desde: meta.desde,
          vezes: meta.weekly_target,
          ...(meta.week_days > 0 && { escolhidos: meta.week_days }),
        })),
      marcas: marcas.filter((marca) => marca.habit_id === habito.id).map((marca) => marca.dia),
      paradas: paradas
        .filter((parada) => parada.habit_id === habito.id)
        .map((parada) => ({
          motivo: parada.reason === MOTIVOS.pausa ? ("pausa" as const) : ("arquivo" as const),
          de: parada.de,
          ate: parada.ate,
        })),
      ...(estudados.length > 0 && { estudo: estudados }),
    };
  });
}
