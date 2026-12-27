import type { Id } from "@app/base/identificadores";
import { type Instante, instante } from "@app/base/tempo";
import { agendar, type Contexto } from "@app/servidor/modulo";
import type { FontesDoModulo } from "./fontes.ts";

export const em = (agora: Instante, ms: number) =>
  instante(new Date(Date.parse(agora) + ms).toISOString());

export function planejar(
  fontes: FontesDoModulo,
  contexto: Contexto,
  tipo: string,
  alvo: Id,
  para?: Instante,
) {
  return agendar(contexto, {
    id: fontes.ids.novo(),
    modulo: "conexoes",
    tipo,
    entidade: alvo,
    conta: alvo,
    ...(para && { para }),
  });
}

export const trabalhosVivos = ({ banco, titular }: Contexto, id: Id) =>
  banco
    .selectFrom("jobs")
    .where("owner_id", "=", titular)
    .where("kind", "=", "conexoes")
    .where("connection_id", "=", id)
    // Posse vencida continua viva. A fila recupera esta mesma linha.
    .where("status", "in", ["pending", "running"]);

export async function temTrabalhoVivo(contexto: Contexto, id: Id, tipo: string) {
  const linha = await trabalhosVivos(contexto, id)
    .select("id")
    .where("entity_type", "=", tipo)
    .limit(1)
    .executeTakeFirst();
  return Boolean(linha);
}

/** O executor trava o trabalho antes da conexão. Comandos seguem a mesma ordem. */
export async function travarTrabalhos(contexto: Contexto, id: Id) {
  const { banco, titular } = contexto;
  const calendarios = banco
    .selectFrom("google_calendars")
    .select("id")
    .where("owner_id", "=", titular)
    .where("connection_id", "=", id);
  await banco
    .selectFrom("jobs")
    .select("id")
    .where("owner_id", "=", titular)
    .where("kind", "=", "conexoes")
    .where("status", "in", ["pending", "running"])
    .where((e) => e.or([e("connection_id", "=", id), e("connection_id", "in", calendarios)]))
    .orderBy("id")
    .forUpdate()
    .execute();
}
