/** Como a escolha, o aviso e a preferência por tipo ficam na cópia deste aparelho. */
import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import type { LeituraDaArea } from "@app/sync/area";
import type { RegistroLocal } from "@app/sync/motor";
import {
  ANTECEDENCIA_DE_PARTIDA,
  type AntecedenciaDeCompromisso,
  type AntecedenciaGravada,
  type Aviso,
  type Escolha,
  type Preferencia,
} from "../dominio.ts";

export const TIPOS = {
  escolha: "escolha_de_aviso",
  aviso: "aviso",
  preferencia: "preferencia_de_aviso",
} as const;

/** O identificador é o do item. */
export interface CamposDaEscolha {
  item_type: string;
  lead: AntecedenciaGravada | null;
  hour: string | null;
  chosen_at: Instante;
  changed_channel: string;
}

export interface CamposDoAvisoGuardado {
  item_type: string;
  item_id: string;
  mark: string;
  due_at: Instante;
  snoozed_until: Instante | null;
  rang_at: Instante | null;
  seen_at: Instante | null;
  canceled: boolean;
  created_at: Instante;
  changed_at: Instante;
  changed_channel: string;
}

export interface CamposDaPreferencia {
  item_type: string;
  enabled: boolean;
  email_enabled: boolean;
  lead: AntecedenciaDeCompromisso | null;
  changed_at: Instante;
  changed_channel: string;
}

const campos = <T>(registro: RegistroLocal) => registro.fields as unknown as T;

export interface AvisoNoAparelho extends Aviso {
  id: Id;
  version: number;
  tipo: string;
  item: Id;
}

export function avisoDoRegistro(registro: RegistroLocal): AvisoNoAparelho {
  const guardado = campos<CamposDoAvisoGuardado>(registro);
  return {
    id: registro.entity_id as Id,
    version: registro.version,
    tipo: guardado.item_type,
    item: guardado.item_id as Id,
    marca: guardado.mark,
    horario: guardado.due_at,
    adiadoAte: guardado.snoozed_until,
    tocadoEm: guardado.rang_at,
    vistoEm: guardado.seen_at,
    cancelado: guardado.canceled,
  };
}

export const avisosGuardados = (leitura: LeituraDaArea) =>
  leitura.registros(TIPOS.aviso).map(avisoDoRegistro);

export interface EscolhaNoAparelho extends Escolha {
  version: number;
  tipo: string;
  item: Id;
}

function escolhaDoRegistro(registro: RegistroLocal): EscolhaNoAparelho {
  const guardada = campos<CamposDaEscolha>(registro);
  return {
    version: registro.version,
    tipo: guardada.item_type,
    item: registro.entity_id as Id,
    antecedencia: guardada.lead,
    hora: guardada.hour,
    definidaEm: guardada.chosen_at,
  };
}

export function escolhaDe(leitura: LeituraDaArea, item: string) {
  const registro = leitura.registro(TIPOS.escolha, item);
  return registro && escolhaDoRegistro(registro);
}

export const escolhasGuardadas = (leitura: LeituraDaArea) =>
  leitura.registros(TIPOS.escolha).map(escolhaDoRegistro);

/** Quem nunca mexeu tem o tipo ligado, sem registro. */
export function preferenciaDe(leitura: LeituraDaArea, tipo: string) {
  const registro = leitura
    .registros(TIPOS.preferencia)
    .find((linha) => campos<CamposDaPreferencia>(linha).item_type === tipo);
  const guardada = registro && campos<CamposDaPreferencia>(registro);
  return {
    id: (registro?.entity_id ?? null) as Id | null,
    version: registro?.version ?? null,
    desligado: guardada ? !guardada.enabled : false,
    antecedencia: guardada?.lead ?? ANTECEDENCIA_DE_PARTIDA,
    mudadoEm: guardada?.changed_at ?? null,
  } satisfies Preferencia & Record<string, unknown>;
}
