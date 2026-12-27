/** Limites de operação da cópia, em milissegundos desde a mudança pendente mais antiga. */
export const LIMITES_DA_COPIA = {
  alertaMs: 30 * 60_000,
  incidenteMs: 45 * 60_000,
  // Um minuto de margem cobre o teto de 30 segundos da transação de escrita.
  pausaMs: 54 * 60_000,
  intervaloDaReservaMs: 10 * 60_000,
} as const;

export type SituacaoDaCopia = "sem_pendencia" | "normal" | "alerta" | "incidente" | "pausada";

/** O relógio e o interruptor chegam de fora; sem pendência não se inventa atraso. */
export function avaliarCopia(idadeMs: number | null, protecaoLigada: boolean) {
  if (idadeMs !== null && (!Number.isFinite(idadeMs) || idadeMs < 0)) {
    throw new Error("Idade da cópia inválida.");
  }
  const situacao: SituacaoDaCopia =
    idadeMs === null
      ? "sem_pendencia"
      : idadeMs >= LIMITES_DA_COPIA.pausaMs && protecaoLigada
        ? "pausada"
        : idadeMs >= LIMITES_DA_COPIA.incidenteMs
          ? "incidente"
          : idadeMs >= LIMITES_DA_COPIA.alertaMs
            ? "alerta"
            : "normal";
  return { situacao, interromperGravacoes: situacao === "pausada" };
}

/** A reserva tenta novamente em até dez minutos; um relógio adiantado não adia a tentativa. */
export function proximaReserva(agora: Date, ultimaTentativa: Date | null, haMudanca: boolean) {
  const instante = agora.getTime();
  const anterior = ultimaTentativa?.getTime();
  if (!Number.isFinite(instante) || (anterior !== undefined && !Number.isFinite(anterior))) {
    throw new Error("Instante da reserva inválido.");
  }
  if (!haMudanca) return null;
  if (anterior === undefined || anterior > instante) return new Date(instante);
  return new Date(Math.max(instante, anterior + LIMITES_DA_COPIA.intervaloDaReservaMs));
}
