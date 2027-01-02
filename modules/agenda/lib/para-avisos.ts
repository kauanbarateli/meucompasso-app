/** Os eventos próprios e as reservas com hora, para os avisos de compromisso. */
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, diaCivilDe, type Instante, somarDias } from "@app/base/tempo";
import type { Contexto } from "@app/servidor/modulo";
import { lerTarefasAbertas } from "@app/tarefas/servidor";
import { projetarIntervalo } from "../dominio.ts";
import { compromissosNaJanela } from "./persistencia.ts";
import { preencherTitulos } from "./titulos.ts";

export interface CompromissoProprio {
  evento: Id;
  /** O dia originalmente previsto: identifica a ocorrência mesmo depois de movida. */
  original: DiaCivil;
  inicio: Instante;
  /** Vazio na reserva de tarefa que este pedido não pode ler. */
  titulo: string;
}

/** Os que começam depois de `desde` e até `ate`. Dia inteiro e reserva de tarefa parada não entram. */
export async function compromissosDaAgenda(
  contexto: Contexto,
  desde: Instante,
  ate: Instante,
): Promise<CompromissoProprio[]> {
  const primeiro = somarDias(diaCivilDe(desde, contexto.fuso), -1);
  const ultimo = somarDias(diaCivilDe(ate, contexto.fuso), 1);
  const linhas = await compromissosNaJanela(
    contexto,
    somarDias(primeiro, -4),
    somarDias(ultimo, 4),
  );
  const eventos = await preencherTitulos(contexto, linhas);
  const abertas = await lerTarefasAbertas(
    contexto,
    eventos.flatMap(({ task_id }) => (task_id ? [task_id] : [])),
  );
  const vivos = eventos.filter(({ task_id }) => !task_id || abertas.has(task_id));
  const achados = new Map<string, CompromissoProprio>();
  for (let dia = primeiro; dia <= ultimo; dia = somarDias(dia, 7)) {
    const { occurrences } = projetarIntervalo(
      vivos,
      dia,
      contexto.fuso,
      undefined,
      Number.POSITIVE_INFINITY,
    );
    for (const oc of occurrences) {
      if (oc.schedule.time === null || oc.starts_at <= desde || oc.starts_at > ate) continue;
      achados.set(JSON.stringify([oc.event_id, oc.original_date]), {
        evento: oc.event_id as Id,
        original: oc.original_date,
        inicio: oc.starts_at,
        titulo: oc.title,
      });
    }
  }
  return [...achados.values()];
}
