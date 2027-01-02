/** Leituras e fila de Estudos no aparelho. */
import type { Visao } from "@app/sync/motor";
import type { Catalogo } from "@app/sync/protocolo";
import { estadoDoCurso } from "./contrato.ts";
import { ID_DA_PREFERENCIA_DE_ESTUDOS } from "./dominio.ts";
import { estadoDaSessao } from "./lib/sessao-contrato.ts";

export {
  aulasPorProjetoNoApp,
  cursosParaBusca,
  cursoVinculavelNoApp,
  type HabitosNoAparelho,
  montarAreaDeEstudos,
  origemDeEstudosNoApp,
  titulosDasSessoesNoApp,
} from "./lib/area-no-aparelho.ts";
export { planoNaCopia, planosNaCopia } from "./lib/plano-local.ts";

export const catalogoLocalDeEstudos: Catalogo = {
  aceitarCurso: { type: "curso", acao: "criar", campos: ["state", "notebook_name"] },
  editarCurso: { type: "curso", acao: "editar" },
  excluirCurso: { type: "curso", acao: "editar" },
  restaurarCurso: { type: "curso", acao: "editar" },
  selecionarCurso: { type: "preferencia_estudos", acao: "editar" },
  // A sessão entra na fila do Mac e sai na ordem em que foi feita.
  iniciarSessaoEstudo: { type: "sessao_de_estudo", acao: "criar", campos: ["state"] },
  registrarSessaoEstudo: { type: "sessao_de_estudo", acao: "criar", campos: ["state"] },
  pausarSessaoEstudo: { type: "sessao_de_estudo", acao: "editar" },
  retomarSessaoEstudo: { type: "sessao_de_estudo", acao: "editar" },
  encerrarSessaoEstudo: { type: "sessao_de_estudo", acao: "editar" },
  corrigirSessaoEstudo: { type: "sessao_de_estudo", acao: "editar" },
  desfazerSessaoEstudo: { type: "sessao_de_estudo", acao: "editar" },
};

/** A linha que a conta tem antes de escolher qualquer curso; o serviço também parte dela. */
export const preferenciaInicialDeEstudos = {
  type: "preferencia_estudos",
  entity_id: ID_DA_PREFERENCIA_DE_ESTUDOS,
  version: 1,
  fields: { selected: null },
};

/** O último curso aberto, com a escolha que ainda espera envio por cima. */
export function preferenciaNaCopia(visao: Visao): { version: number; selected: string | null } {
  const linha = visao.registros.find(
    (registro) =>
      registro.type === "preferencia_estudos" &&
      registro.entity_id === ID_DA_PREFERENCIA_DE_ESTUDOS,
  );
  return {
    version: linha?.version || 1,
    selected: typeof linha?.fields.selected === "string" ? linha.fields.selected : null,
  };
}
export function cursosNaCopia(visao: Visao) {
  return visao.registros.flatMap((registro) => {
    if (
      registro.type !== "curso" ||
      registro.fields.deleted === true ||
      typeof registro.fields.state !== "string"
    )
      return [];
    try {
      if (!estadoDoCurso.safeParse(JSON.parse(registro.fields.state)).success) return [];
    } catch {
      return [];
    }
    return [
      {
        id: registro.entity_id,
        version: registro.version,
        state: registro.fields.state,
        deleted: false,
      },
    ];
  });
}

/** O encaixe entregue a Projetos na montagem local; a conta segue no domínio de Projetos. */
export function aulasPorProjetoNaCopia(
  visao: Visao,
): ReadonlyMap<string, readonly ("done" | "open")[]> {
  const resultado = new Map<string, ("done" | "open")[]>();
  for (const lido of cursosNaCopia(visao)) {
    const curso = estadoDoCurso.parse(JSON.parse(lido.state));
    if (curso.project_id)
      resultado.set(
        curso.project_id,
        curso.subjects.flatMap((materia) =>
          materia.lessons.map((aula) => (aula.completed ? "done" : "open")),
        ),
      );
  }
  return resultado;
}

/** Projetos lê só o que a cópia do titular conhece. */
export const cursoVinculavelNoAparelho = {
  tipo: "curso",
  titulo: "Cursos",
  icone: "capelo",
  ler(visao: Visao, alvos: readonly string[]) {
    const cursos = new Map(cursosNaCopia(visao).map((curso) => [curso.id, curso]));
    return new Map(
      alvos.flatMap((id) => {
        const curso = cursos.get(id);
        if (!curso) return [];
        const estado = estadoDoCurso.parse(JSON.parse(curso.state));
        return [
          [id, { titulo: estado.name, situacao: null, destino: `/estudos?curso=${id}` }] as const,
        ];
      }),
    );
  },
  listar(visao: Visao, limite: number) {
    return cursosNaCopia(visao)
      .slice(0, limite)
      .map((curso) => ({
        id: curso.id,
        titulo: estadoDoCurso.parse(JSON.parse(curso.state)).name,
        situacao: null,
      }));
  },
};

/** O caderno nasce no mesmo recibo do curso; até lá a cópia o apresenta sem gravar outra criação. */
export function comCadernosDeCursosPendentes(visao: Visao): Visao {
  const registros = [...visao.registros];
  for (const p of visao.pendencias) {
    if (
      p.command !== "aceitarCurso" ||
      typeof p.changes.state?.next !== "string" ||
      typeof p.changes.notebook_name?.next !== "string"
    )
      continue;
    try {
      const curso = estadoDoCurso.parse(JSON.parse(p.changes.state.next));
      const id = curso.notebook_id;
      if (!id || registros.some((r) => r.type === "caderno" && r.entity_id === id)) continue;
      registros.push({
        type: "caderno",
        entity_id: id,
        version: 1,
        fields: { name: p.changes.notebook_name.next, created_at: p.criadaEm },
        epoca: null,
        apos: p.operationId,
        situacao: "salvo_neste_aparelho",
      });
    } catch {
      /* Uma criação inválida não inventa um caderno. */
    }
  }
  return { ...visao, registros };
}

/** O envio que usa esse caderno espera o recibo da criação conjunta. */
export function cadernoDeCursoPorSair(visao: Visao, id: unknown): boolean {
  if (typeof id !== "string") return false;
  return visao.pendencias.some((p) => {
    if (
      p.command !== "aceitarCurso" ||
      p.estado === "recebido" ||
      typeof p.changes.state?.next !== "string"
    )
      return false;
    try {
      return estadoDoCurso.parse(JSON.parse(p.changes.state.next)).notebook_id === id;
    } catch {
      return false;
    }
  });
}

/** Os registros de sessão recebidos na cópia do titular. */
export function sessoesNaCopia(visao: Visao) {
  return visao.registros.flatMap((registro) => {
    if (registro.type !== "sessao_de_estudo" || typeof registro.fields.state !== "string")
      return [];
    try {
      if (!estadoDaSessao.safeParse(JSON.parse(registro.fields.state)).success) return [];
    } catch {
      return [];
    }
    return [{ id: registro.entity_id, version: registro.version, state: registro.fields.state }];
  });
}

export { sessoesParaTarefasNaCopia } from "./lib/sessao-local.ts";

/** Os cursos cujo estudo conta num hábito, como o serviço os entrega. Aqui só se lê. */
export function ligacoesNaCopia(visao: Visao) {
  return visao.registros.flatMap((registro) => {
    if (registro.type !== "habito_do_curso") return [];
    const { habit_id } = registro.fields;
    if (habit_id !== null && typeof habit_id !== "string") return [];
    return [{ id: registro.entity_id, version: registro.version, habit_id }];
  });
}
