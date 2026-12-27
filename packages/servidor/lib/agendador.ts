/** O que a chamada do agendador confere antes de qualquer consulta. */
import { createHash, timingSafeEqual } from "node:crypto";
import type { Instante } from "@app/base/tempo";
import { LIMITES } from "./limites.ts";

/** A hospedagem pede ao menos 16 caracteres. */
const SEGREDO_MINIMO = 16;

/**
 * Nulo: pode atender. Sem segredo configurado, recusa todos. A comparação é entre resumos, que
 * têm o mesmo tamanho: o tempo não diz o comprimento nem o começo do segredo.
 */
export function recusaDoAgendador(pedido: Request, segredo: string | undefined): 401 | 503 | null {
  if (!segredo || segredo.length < SEGREDO_MINIMO) return 503;
  const resumo = (texto: string) => createHash("sha256").update(texto).digest();
  const recebido = pedido.headers.get("authorization") ?? "";
  return timingSafeEqual(resumo(recebido), resumo(`Bearer ${segredo}`)) ? null : 401;
}

/**
 * A limpeza diária pega carona na reserva, sem consultar o banco para saber se é hora. Das duas
 * chamadas por hora, só a primeira cai nesta janela, mesmo com os 15 minutos de atraso. 7h UTC
 * é madrugada no Brasil.
 */
export const horaDaLimpeza = (agora: Instante) =>
  agora.slice(11, 13) === "07" && Number(agora.slice(14, 16)) < LIMITES.limpezaJanelaMinutos;
