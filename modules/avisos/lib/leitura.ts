/** As linhas deste titular, já no formato das regras. */
import type { Id } from "@app/base/identificadores";
import { type Instante, instante } from "@app/base/tempo";
import type { Contexto } from "@app/servidor/modulo";
import {
  ANTECEDENCIA_DE_PARTIDA,
  type AntecedenciaDeCompromisso,
  type Aviso,
  type Escolha,
  type Preferencia,
} from "../dominio.ts";
import { tabelas } from "./tabelas.ts";

const lido = (data: Date | string): Instante => instante(new Date(data).toISOString());
const talvez = (data: Date | string | null) => (data === null ? null : lido(data));

export interface AvisoGuardado extends Aviso {
  id: Id;
  version: number;
  tipo: string;
  item: Id;
  alteradoEm: Instante;
}

export async function avisosDoTitular(
  contexto: Contexto,
  filtro: {
    item?: Id;
    id?: Id;
    pendentes?: boolean;
    tipo?: string;
    /** Com os pendentes, deixa de fora a história anterior a este instante. */
    desde?: Instante;
  } = {},
): Promise<AvisoGuardado[]> {
  let consulta = tabelas(contexto)
    .selectFrom("notices")
    .selectAll()
    .where("owner_id", "=", contexto.titular);
  if (filtro.item) consulta = consulta.where("item_id", "=", filtro.item);
  if (filtro.id) consulta = consulta.where("id", "=", filtro.id);
  if (filtro.tipo) consulta = consulta.where("item_type", "=", filtro.tipo);
  const { desde } = filtro;
  if (desde) {
    consulta = consulta.where((e) =>
      e.or([
        e("due_at", ">=", desde),
        e.and([e("rang_at", "is", null), e("canceled", "=", false)]),
      ]),
    );
  }
  if (filtro.pendentes) {
    consulta = consulta.where("canceled", "=", false).where("rang_at", "is", null);
  }
  const linhas = await consulta.orderBy("id").execute();
  return linhas.map((linha) => ({
    id: linha.id as Id,
    version: linha.version,
    tipo: linha.item_type,
    item: linha.item_id as Id,
    marca: linha.mark,
    horario: lido(linha.due_at),
    adiadoAte: talvez(linha.snoozed_until),
    tocadoEm: talvez(linha.rang_at),
    vistoEm: talvez(linha.seen_at),
    cancelado: linha.canceled,
    alteradoEm: lido(linha.changed_at),
  }));
}

export interface EscolhaGuardada extends Escolha {
  item: Id;
  tipo: string;
  version: number;
}

export async function escolhasDoTitular(
  contexto: Contexto,
  filtro: { item?: Id; tipo?: string } = {},
): Promise<EscolhaGuardada[]> {
  let consulta = tabelas(contexto)
    .selectFrom("notice_choices")
    .selectAll()
    .where("owner_id", "=", contexto.titular);
  if (filtro.item) consulta = consulta.where("item_id", "=", filtro.item);
  if (filtro.tipo) consulta = consulta.where("item_type", "=", filtro.tipo);
  const linhas = await consulta.orderBy("item_id").execute();
  return linhas.map((linha) => ({
    item: linha.item_id as Id,
    tipo: linha.item_type,
    version: linha.version,
    antecedencia: linha.lead,
    hora: linha.hour,
    definidaEm: lido(linha.chosen_at),
  }));
}

export async function preferenciaDe(
  contexto: Contexto,
  tipo: string,
): Promise<
  Preferencia & {
    id: Id | null;
    version: number | null;
    emailLigado: boolean;
    /** Só tem efeito nos compromissos. */
    antecedencia: AntecedenciaDeCompromisso;
  }
> {
  const linha = await tabelas(contexto)
    .selectFrom("notice_types")
    .select(["id", "version", "enabled", "email_enabled", "lead", "changed_at"])
    .where("owner_id", "=", contexto.titular)
    .where("item_type", "=", tipo)
    .executeTakeFirst();
  return linha
    ? {
        id: linha.id as Id,
        version: linha.version,
        desligado: !linha.enabled,
        emailLigado: linha.email_enabled,
        antecedencia: linha.lead ?? ANTECEDENCIA_DE_PARTIDA,
        mudadoEm: lido(linha.changed_at),
      }
    : {
        id: null,
        version: null,
        desligado: false,
        emailLigado: false,
        antecedencia: ANTECEDENCIA_DE_PARTIDA,
        mudadoEm: null,
      };
}
