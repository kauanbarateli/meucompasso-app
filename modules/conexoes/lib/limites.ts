/** Intervalos do módulo em minutos. Uma indisponibilidade confirmada pela fila não esgota as tentativas. */
export const ESPERAS_MINUTOS = [1, 5, 15, 30, 60, 180, 360] as const;
export const MINUTO_MS = 60_000;

/** Proposta para a etapa de revogação ao excluir a conta (ADR 0034). */
export const PRAZO_DE_REVOGACAO_NA_EXCLUSAO_DIAS = 7;
