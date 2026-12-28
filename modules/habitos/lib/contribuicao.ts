/**
 * A contribuição de outra fonte ao hábito, guardada à parte da marca feita à mão (ADR 0133). Quem
 * contribui é identificado por uma referência dele: repetir não soma, e retirar leva só a dele.
 */
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, diaCivilDe } from "@app/base/tempo";
import { desativadoPelaPessoa } from "@app/servidor/interruptores";
import type { Contexto, RegistroMudado } from "@app/servidor/modulo";
import { sql } from "kysely";
import { situacaoDoDia } from "../dominio.ts";
import { habitosDoTitular } from "./leitura.ts";
import { tabelas } from "./tabelas.ts";

export interface Contribuicao {
  habito: Id;
  dia: DiaCivil;
}

/** O hábito é do titular, a área está ligada e ele não foi arquivado. */
export async function recebeContribuicao(contexto: Contexto, habito: Id): Promise<boolean> {
  if (await desativadoPelaPessoa(contexto, "habitos")) return false;
  const [lido] = await habitosDoTitular(contexto, habito);
  return Boolean(
    lido && !lido.paradas.some(({ motivo, ate }) => motivo === "arquivo" && ate === null),
  );
}

/** Os que podem receber hoje, para a pessoa escolher; com a área desligada, nenhum. */
export async function habitosQueRecebem(contexto: Contexto): Promise<{ id: Id; nome: string }[]> {
  if (await desativadoPelaPessoa(contexto, "habitos")) return [];
  return (await habitosDoTitular(contexto))
    .filter(
      ({ paradas }) => !paradas.some(({ motivo, ate }) => motivo === "arquivo" && ate === null),
    )
    .map(({ id, nome }) => ({ id, nome }));
}

export async function contribuicaoDe(
  contexto: Contexto,
  referencia: Id,
): Promise<Contribuicao | null> {
  const linha = await tabelas(contexto)
    .selectFrom("habit_contributions")
    .select(["habit_id", sql<DiaCivil>`day::text`.as("dia")])
    .where("owner_id", "=", contexto.titular)
    .where("reference", "=", referencia)
    .executeTakeFirst();
  return linha ? { habito: linha.habit_id as Id, dia: linha.dia } : null;
}

/** O hábito mudou fora de um comando dele: quem guarda cópia precisa lê-lo de novo. */
async function habitoMudou(contexto: Contexto, habito: Id): Promise<RegistroMudado[]> {
  const linha = await tabelas(contexto)
    .updateTable("habits")
    .set({ version: sql<number>`version + 1` })
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", habito)
    .returning("version")
    .executeTakeFirst();
  return linha ? [{ tipo: "habito", id: habito, versao: linha.version }] : [];
}

/**
 * Retirar vale mesmo com Hábitos desligado: é quem contribuiu limpando o que é dele. Sem isso, o
 * dia de uma sessão desfeita voltaria marcado ao religar.
 */
export async function retirarContribuicao(
  contexto: Contexto,
  referencia: Id,
): Promise<RegistroMudado[]> {
  const antes = await contribuicaoDe(contexto, referencia);
  if (!antes) return [];
  await tabelas(contexto)
    .deleteFrom("habit_contributions")
    .where("owner_id", "=", contexto.titular)
    .where("reference", "=", referencia)
    .execute();
  return habitoMudou(contexto, antes.habito);
}

/**
 * Com Hábitos desligado, nenhuma contribuição se cria nem se move. Ligado, vale a mesma regra da
 * marca feita à mão: dia parado, futuro ou anterior ao hábito não recebe.
 * Se a referência mudou para um dia assim, a contribuição dela sai.
 */
export async function registrarContribuicao(
  contexto: Contexto,
  { referencia, habito, dia }: Contribuicao & { referencia: Id },
): Promise<RegistroMudado[]> {
  if (await desativadoPelaPessoa(contexto, "habitos")) return [];
  const [lido] = await habitosDoTitular(contexto, habito);
  const situacao =
    lido &&
    situacaoDoDia(
      { ...lido, marcas: new Set(lido.marcas) },
      dia,
      diaCivilDe(contexto.agora, contexto.fuso),
    );
  if (situacao !== "livre" && situacao !== "marcado")
    return retirarContribuicao(contexto, referencia);
  const antes = await contribuicaoDe(contexto, referencia);
  await tabelas(contexto)
    .insertInto("habit_contributions")
    .values({
      owner_id: contexto.titular,
      reference: referencia,
      habit_id: habito,
      day: dia,
      source: "study",
      created_at: contexto.agora,
      changed_at: contexto.agora,
    })
    .onConflict((conflito) =>
      conflito.columns(["owner_id", "reference"]).doUpdateSet({
        habit_id: habito,
        day: dia,
        version: sql`habit_contributions.version + 1`,
        changed_at: contexto.agora,
      }),
    )
    .execute();
  const anterior =
    antes && antes.habito !== habito ? await habitoMudou(contexto, antes.habito) : [];
  return [...anterior, ...(await habitoMudou(contexto, habito))];
}
