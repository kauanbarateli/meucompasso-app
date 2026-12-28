/** Cálculos sem relógio próprio, para retomada e totais de uma sessão de estudo. */
import { type DiaCivil, type Instante, somarDias } from "@app/base/tempo";

export type CronometroDeEstudo =
  | { situacao: "andando"; acumuladoMs: number; inicio: Instante }
  | { situacao: "pausado"; acumuladoMs: number; inicio: null };

export function iniciarCronometro(agora: Instante): CronometroDeEstudo {
  return { situacao: "andando", acumuladoMs: 0, inicio: agora };
}

function tempoDecorrido(cronometro: CronometroDeEstudo, agora: Instante): number {
  if (!Number.isSafeInteger(cronometro.acumuladoMs) || cronometro.acumuladoMs < 0)
    throw new RangeError("Duração inválida.");
  if (cronometro.situacao === "pausado") return cronometro.acumuladoMs;
  const decorrido = Date.parse(agora) - Date.parse(cronometro.inicio);
  if (!Number.isSafeInteger(decorrido) || decorrido < 0)
    throw new RangeError("Instante anterior ao início.");
  const total = cronometro.acumuladoMs + decorrido;
  if (!Number.isSafeInteger(total)) throw new RangeError("Duração inválida.");
  return total;
}

export function pausarCronometro(
  cronometro: CronometroDeEstudo,
  agora: Instante,
): CronometroDeEstudo {
  if (cronometro.situacao !== "andando") throw new RangeError("A sessão já está pausada.");
  return { situacao: "pausado", acumuladoMs: tempoDecorrido(cronometro, agora), inicio: null };
}

export function retomarCronometro(
  cronometro: CronometroDeEstudo,
  agora: Instante,
): CronometroDeEstudo {
  if (cronometro.situacao !== "pausado") throw new RangeError("A sessão já está em andamento.");
  return { situacao: "andando", acumuladoMs: tempoDecorrido(cronometro, agora), inicio: agora };
}

/** Não descarta uma sessão mais curta que um minuto. */
export function encerrarCronometro(cronometro: CronometroDeEstudo, agora: Instante): number {
  return Math.ceil(tempoDecorrido(cronometro, agora) / 60_000);
}

export interface SessaoParaResumo {
  id: string;
  dia: DiaCivil;
  minutos: number;
  desfeita: boolean;
}

/** O início da semana é passado pelo plano: cada registro e cada dia contam uma vez. */
export function resumoDaSemana(sessoes: readonly SessaoParaResumo[], inicio: DiaCivil) {
  const fim = somarDias(inicio, 7);
  const unicas = new Map(sessoes.map((sessao) => [sessao.id, sessao]));
  const dias = new Set<DiaCivil>();
  let minutos = 0;
  for (const sessao of unicas.values()) {
    if (sessao.desfeita || sessao.dia < inicio || sessao.dia >= fim) continue;
    if (!Number.isSafeInteger(sessao.minutos) || sessao.minutos < 0)
      throw new RangeError("Duração inválida.");
    minutos += sessao.minutos;
    dias.add(sessao.dia);
  }
  return { minutos, dias: dias.size };
}
