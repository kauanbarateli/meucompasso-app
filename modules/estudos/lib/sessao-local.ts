/** A mesma projeção de Estudos para Tarefas, só com o que a cópia do Mac conhece. */
import { identificador } from "@app/base/identificadores";
import { diaCivilDe, type Fuso, type Instante, instante, instanteDaParede } from "@app/base/tempo";
import type { Visao } from "@app/sync/motor";
import { estadoDoCurso } from "../contrato.ts";
import { tituloDaSessao } from "./plano.ts";
import { planoNaCopia, planosNaCopia } from "./plano-local.ts";
import { estadoDaSessao } from "./sessao-contrato.ts";

export function sessoesParaTarefasNaCopia(visao: Visao, agora: Instante, fuso: Fuso) {
  const hoje = diaCivilDe(agora, fuso);
  const registros = visao.registros.flatMap((linha) => {
    if (linha.type !== "sessao_de_estudo" || typeof linha.fields.state !== "string") return [];
    try {
      const estado = estadoDaSessao.parse(JSON.parse(linha.fields.state));
      return [{ linha, estado }];
    } catch {
      return [];
    }
  });
  return planosNaCopia(visao).flatMap((linha) => {
    const plano = planoNaCopia(visao, linha.id, fuso);
    if (!plano) return [];
    const curso = visao.registros.find(
      (item) =>
        item.type === "curso" && item.entity_id === plano.course_id && item.fields.deleted !== true,
    );
    if (!curso || typeof curso.fields.state !== "string") return [];
    let estadoCurso: ReturnType<typeof estadoDoCurso.parse>;
    try {
      estadoCurso = estadoDoCurso.parse(JSON.parse(curso.fields.state));
    } catch {
      return [];
    }
    const materia = estadoCurso.subjects.find((item) => item.id === plano.subject_id);
    if (!materia) return [];
    const nomes = new Map(materia.lessons.map((aula) => [aula.id, aula.name]));
    return plano.sessions.flatMap((sessao) => {
      if (sessao.date > hoje) return [];
      const dela = registros.filter(({ estado }) => estado.planned_id === sessao.id);
      const concluida = dela.findLast(({ estado }) => estado.status === "concluida");
      const aberta = dela.findLast(
        ({ estado }) => estado.status === "andando" || estado.status === "pausada",
      );
      const pendencia =
        concluida &&
        visao.pendencias.findLast(
          (p) =>
            p.entityId === concluida.linha.entity_id &&
            ["registrarSessaoEstudo", "encerrarSessaoEstudo"].includes(p.command),
        );
      const terminado = concluida
        ? concluida.estado.completed_at
          ? instante(concluida.estado.completed_at)
          : pendencia
            ? instante(pendencia.criadaEm)
            : instanteDaParede(concluida.estado.day, fuso)
        : null;
      if (terminado && sessao.date < hoje && diaCivilDe(terminado, fuso) !== hoje) return [];
      const title = tituloDaSessao(
        {
          data: sessao.date as typeof hoje,
          inicio: sessao.start,
          minutos: sessao.minutes,
          tipo: sessao.kind,
          aulaId: sessao.lesson_id,
          parte: sessao.part,
          partes: sessao.parts,
        },
        materia.name,
        nomes,
      );
      const status = concluida
        ? ("done" as const)
        : aberta
          ? ("in_progress" as const)
          : ("open" as const);
      const due_time = `${String(Math.floor(sessao.start / 60)).padStart(2, "0")}:${String(sessao.start % 60).padStart(2, "0")}`;
      return [
        {
          id: identificador(sessao.id),
          version: 1,
          title,
          description: "",
          due_on: sessao.date as typeof hoje,
          due_time,
          completed_at: terminado,
          status,
          source: {
            id: "estudos",
            name: "Estudos",
            original_status: concluida ? "Concluída" : aberta ? "Em andamento" : "A fazer",
          },
        },
      ];
    });
  });
}
