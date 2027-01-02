/** O que os avisos recebem de quem monta o app, e como pedem para a fila olhar de novo. */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import { agendar, type Contexto } from "@app/servidor/modulo";
import type { FonteDeAvisos, FonteDeCompromissos } from "./fontes.ts";

export interface Meios {
  fontes: ReadonlyMap<string, FonteDeAvisos>;
  compromissos?: FonteDeCompromissos | undefined;
  ids: GeradorDeIds;
  /** Diagnóstico sem conteúdo: só contagens. */
  registrar?: ((registro: Record<string, string | number>) => void) | undefined;
}

/** A fila olha o aviso naquela hora e relê tudo: o trabalho só leva o identificador. */
export const acordarEm = (contexto: Contexto, { ids }: Meios, aviso: Id, para: Instante) =>
  agendar(contexto, { id: ids.novo(), modulo: "avisos", tipo: "aviso", entidade: aviso, para });
