/** Curso, matérias e aulas pertencem à conta e não vão a diagnóstico ou recibo. */
import { createHash } from "node:crypto";
import { type Id, identificador } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import { projetoRecebeCurso, registrarVinculosCriados } from "@app/projetos/servidor";
import {
  type Campos,
  type Canal,
  type ComandoComImpedimento,
  type Contexto,
  definirServidor,
  type Entidade,
  type FonteDeBusca,
  type RegistroVinculado,
  SO_COMANDOS_E_BLOCOS,
  type TipoVinculavel,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  aceiteDoCurso,
  cursoPedido,
  edicaoDoCurso,
  estadoDoCurso,
  exclusaoDoCurso,
  restauracaoDoCurso,
  selecaoDeCurso,
  semEntrada,
} from "./contrato.ts";
import { ID_DA_PREFERENCIA_DE_ESTUDOS } from "./dominio.ts";
import {
  comandoDeLigacao,
  comHabitoDoCurso,
  consultaDasLigacoes,
  consultaDosHabitos,
  copiaDasLigacoes,
  dadosDasLigacoes,
  type HabitosDoEstudo,
  inventarioDasLigacoes,
} from "./lib/habito-do-curso.ts";
import {
  comandosDoPlano,
  consultasDoPlano,
  copiaDoPlano,
  dadosDoPlano,
  inventarioDoPlano,
  retirarPlanosDoCurso,
} from "./lib/plano-no-servidor.ts";
import {
  comandosDasSessoes,
  consultasDasSessoes,
  copiaDasSessoes,
  dadosDasSessoes,
  inventarioDasSessoes,
} from "./lib/sessao-no-servidor.ts";

export type { HabitosDoEstudo } from "./lib/habito-do-curso.ts";
export { sessoesPlanejadas } from "./lib/plano-no-servidor.ts";
export {
  sessoesConcluidas,
  sessoesParaTarefas,
  titulosDasSessoes,
} from "./lib/sessao-no-servidor.ts";

type Linha = {
  id: string;
  version: number;
  state: string;
  deleted: boolean;
  changed_at: Date;
  changed_channel: Canal;
};
async function linha({ banco, titular }: Contexto, id: Id) {
  return (
    await sql<Linha>`SELECT id, version, state, deleted, changed_at, changed_channel FROM study_courses WHERE owner_id = ${titular} AND id = ${id}`.execute(
      banco,
    )
  ).rows[0];
}
function idDoVinculo(curso: Id, projeto: string, tipo: string): Id {
  const bytes = createHash("sha256").update(`estudos:${curso}:${projeto}:${tipo}`).digest();
  bytes[6] = ((bytes[6] ?? 0) & 15) | 128;
  bytes[8] = ((bytes[8] ?? 0) & 63) | 128;
  const hex = bytes.toString("hex").slice(0, 32);
  return identificador(hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-"));
}
function vinculosDoCurso(id: Id, state: string) {
  const curso = estadoDoCurso.parse(JSON.parse(state));
  if (!curso.project_id) return [];
  const project = curso.project_id as Id;
  const vinculos = [{ id: idDoVinculo(id, project, "curso"), project, kind: "curso", target: id }];
  if (curso.notebook_id)
    vinculos.push({
      id: idDoVinculo(id, project, "caderno"),
      project,
      kind: "caderno",
      target: curso.notebook_id as Id,
    });
  return vinculos;
}

const entidade: Entidade = {
  tipo: "curso",
  async ler(contexto, id) {
    const lido = await linha(contexto, id);
    if (!lido) return null;
    return {
      versao: lido.version,
      campos: { state: lido.state, deleted: lido.deleted },
      alteradoEm: instante(new Date(lido.changed_at).toISOString()),
      canal: lido.changed_channel,
    };
  },
  async inserir(contexto, id, { campos, agora, versao, canal }) {
    await sql`INSERT INTO study_courses (owner_id, id, version, state, deleted, created_at, changed_at, changed_channel)
      VALUES (${contexto.titular}, ${id}, ${versao}, ${campos.state as string}, false, ${agora}, ${agora}, ${canal})`.execute(
      contexto.banco,
    );
    const vinculos = vinculosDoCurso(id, campos.state as string);
    await registrarVinculosCriados(
      contexto,
      vinculos.map((vinculo) => ({ ...vinculo, canal })),
    );
  },
  async atualizar(contexto, id, { campos, agora, versao, canal }) {
    const anterior = await linha(contexto, id);
    const state = (campos.state as string | undefined) ?? anterior?.state;
    if (!state) throw new Error("Curso ausente.");
    const deleted = (campos.deleted as boolean | undefined) ?? anterior?.deleted ?? false;
    await sql`INSERT INTO study_courses (owner_id, id, version, state, deleted, created_at, changed_at, changed_channel)
      VALUES (${contexto.titular}, ${id}, ${versao}, ${state}, ${deleted}, ${agora}, ${agora}, ${canal})
      ON CONFLICT (owner_id, id) DO UPDATE SET version = EXCLUDED.version, state = EXCLUDED.state,
      deleted = EXCLUDED.deleted, changed_at = EXCLUDED.changed_at, changed_channel = EXCLUDED.changed_channel`.execute(
      contexto.banco,
    );
    // O plano sai junto do curso; desfazer a exclusão do curso não o traz de volta.
    if (deleted && anterior && !anterior.deleted) await retirarPlanosDoCurso(contexto, id, canal);
    if (anterior && typeof campos.state === "string") {
      const antes = estadoDoCurso.parse(JSON.parse(anterior.state));
      const depois = estadoDoCurso.parse(JSON.parse(campos.state));
      if (!antes.project_id && depois.project_id) {
        const vinculos = vinculosDoCurso(id, campos.state);
        await registrarVinculosCriados(
          contexto,
          vinculos.map((vinculo) => ({ ...vinculo, canal })),
        );
      }
    }
  },
  async remover() {
    throw new Error("Curso usa exclusão reversível.");
  },
};
const recusa = {
  code: "registro_indisponivel",
  message: "Este projeto não está disponível.",
} as const;
async function conferirProjeto(contexto: Contexto, id: Id, campos: Campos) {
  if (typeof campos.state !== "string") return null;
  const curso = estadoDoCurso.parse(JSON.parse(campos.state));
  if (!curso.project_id) return null;
  if (!(await projetoRecebeCurso(contexto, curso.project_id as Id))) return recusa;
  const existente = await sql<{
    id: string;
  }>`SELECT id FROM study_courses WHERE owner_id = ${contexto.titular}
    AND id <> ${id} AND NOT deleted AND (state::jsonb ->> 'project_id') = ${curso.project_id} LIMIT 1`.execute(
    contexto.banco,
  );
  return existente.rows.length ? recusa : null;
}
const reservado = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "conta.escrever",
  entidade,
  sigilosos: ["state", "notebook_name"],
} as const;
const aceitarCurso: ComandoComImpedimento = {
  ...reservado,
  operacao: "criar",
  campos: aceiteDoCurso,
  acaoUtil: true,
  async impedimento(contexto, id, campos) {
    const curso = estadoDoCurso.parse(JSON.parse(campos.state as string));
    if ((curso.notebook_id === null) !== (campos.notebook_name === null))
      return { code: "invalido", message: "Confira o caderno." };
    return conferirProjeto(contexto, id, campos);
  },
  async tambemMudamNaCriacao(_contexto, id, campos) {
    return vinculosDoCurso(id, campos.state as string).map((vinculo) => ({
      tipo: "vinculo_de_projeto",
      id: vinculo.id,
      versao: 1,
    }));
  },
  async juntoNaCriacao(_contexto, _id, campos) {
    const curso = estadoDoCurso.parse(JSON.parse(campos.state as string));
    if (!curso.notebook_id || typeof campos.notebook_name !== "string") return null;
    return {
      comando: "criarCaderno",
      entityId: curso.notebook_id as Id,
      changes: { name: { next: campos.notebook_name } },
    };
  },
};
const editarCurso: ComandoComImpedimento = {
  ...reservado,
  operacao: "editar",
  podeSerJunto: true,
  campos: edicaoDoCurso,
  semJuncao: true,
  async impedimento(contexto, id, campos) {
    const anterior = await linha(contexto, id);
    if (!anterior || anterior.deleted) return recusa;
    const antigo = estadoDoCurso.parse(JSON.parse(anterior.state));
    const novo = estadoDoCurso.parse(JSON.parse(campos.state as string));
    if (antigo.notebook_id !== novo.notebook_id) return recusa;
    if (antigo.project_id && antigo.project_id !== novo.project_id) return recusa;
    if (antigo.project_id === novo.project_id) return null;
    return conferirProjeto(contexto, id, campos);
  },
  async tambemMudam(contexto, id, campos) {
    const anterior = await linha(contexto, id);
    if (!anterior || typeof campos.state !== "string") return [];
    const antes = estadoDoCurso.parse(JSON.parse(anterior.state));
    const depois = estadoDoCurso.parse(JSON.parse(campos.state));
    if (antes.project_id || !depois.project_id) return [];
    return vinculosDoCurso(id, campos.state).map((vinculo) => ({
      tipo: "vinculo_de_projeto",
      id: vinculo.id,
      versao: 1,
    }));
  },
};
const excluirCurso: ComandoComImpedimento = {
  ...reservado,
  operacao: "editar",
  campos: exclusaoDoCurso,
  semJuncao: true,
  async impedimento(contexto, id) {
    const anterior = await linha(contexto, id);
    return anterior && !anterior.deleted ? null : recusa;
  },
};
const restaurarCurso: ComandoComImpedimento = {
  ...reservado,
  operacao: "editar",
  campos: restauracaoDoCurso,
  semJuncao: true,
  async impedimento(contexto, id) {
    const anterior = await linha(contexto, id);
    if (!anterior?.deleted) return recusa;
    return conferirProjeto(contexto, id, { state: anterior.state });
  },
};

export async function aulasPorProjeto(
  contexto: Contexto,
): Promise<ReadonlyMap<string, readonly ("done" | "open")[]>> {
  const linhas = await sql<{
    state: string;
  }>`SELECT state FROM study_courses WHERE owner_id = ${contexto.titular} AND NOT deleted`.execute(
    contexto.banco,
  );
  const resposta = new Map<string, ("done" | "open")[]>();
  for (const linha of linhas.rows) {
    const curso = estadoDoCurso.parse(JSON.parse(linha.state));
    if (curso.project_id)
      resposta.set(
        curso.project_id,
        curso.subjects.flatMap((materia) =>
          materia.lessons.map((aula) => (aula.completed ? "done" : "open")),
        ),
      );
  }
  return resposta;
}
type Preferencia = {
  selected: string | null;
  version: number;
  changed_at: Date;
  changed_channel: Canal;
};
async function preferencia(contexto: Contexto) {
  return (
    await sql<Preferencia>`SELECT selected, version, changed_at, changed_channel FROM study_preferences WHERE owner_id = ${contexto.titular}`.execute(
      contexto.banco,
    )
  ).rows[0];
}
const preferenciaEntidade: Entidade = {
  tipo: "preferencia_estudos",
  async ler(contexto, id) {
    if (id !== ID_DA_PREFERENCIA_DE_ESTUDOS) return null;
    const lida = await preferencia(contexto);
    return {
      versao: lida?.version ?? 1,
      campos: { selected: lida?.selected ?? null },
      alteradoEm: lida ? instante(new Date(lida.changed_at).toISOString()) : contexto.agora,
      canal: lida?.changed_channel ?? "web",
    };
  },
  async inserir() {
    throw new Error("Preferência inicial é virtual.");
  },
  async atualizar(contexto, id, { campos, agora, versao, canal }) {
    if (id !== ID_DA_PREFERENCIA_DE_ESTUDOS) throw new Error("Preferência inválida.");
    const { selected } = selecaoDeCurso.parse(campos);
    await sql`INSERT INTO study_preferences (owner_id, selected, version, changed_at, changed_channel)
      VALUES (${contexto.titular}, ${selected}, ${versao}, ${agora}, ${canal})
      ON CONFLICT (owner_id) DO UPDATE SET selected = EXCLUDED.selected, version = EXCLUDED.version,
      changed_at = EXCLUDED.changed_at, changed_channel = EXCLUDED.changed_channel`.execute(
      contexto.banco,
    );
  },
  async remover() {
    throw new Error("A preferência sai com a conta.");
  },
};
const selecionarCurso: ComandoComImpedimento = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "conta.escrever",
  operacao: "editar",
  entidade: preferenciaEntidade,
  campos: selecaoDeCurso,
  async impedimento(contexto, _id, campos) {
    if (campos.selected === null) return null;
    const curso = await linha(contexto, campos.selected as Id);
    return curso && !curso.deleted ? null : recusa;
  },
};

const cursoVinculavel: TipoVinculavel = {
  tipo: "curso",
  titulo: "Cursos",
  icone: "capelo",
  async listar(contexto, limite) {
    const linhas = await sql<{
      id: string;
      state: string;
    }>`SELECT id, state FROM study_courses WHERE owner_id = ${contexto.titular} AND NOT deleted ORDER BY changed_at DESC, id LIMIT ${limite}`.execute(
      contexto.banco,
    );
    return linhas.rows.map((linha) => ({
      id: linha.id as Id,
      titulo: estadoDoCurso.parse(JSON.parse(linha.state)).name,
      situacao: null,
    }));
  },
  async ler(contexto, ids) {
    if (!ids.length) return new Map();
    const linhas = await sql<{
      id: string;
      state: string;
      deleted: boolean;
    }>`SELECT id, state, deleted FROM study_courses WHERE owner_id = ${contexto.titular} AND id = ANY(${ids}::uuid[])`.execute(
      contexto.banco,
    );
    return new Map(
      linhas.rows.map((linha): [Id, RegistroVinculado] => [
        linha.id as Id,
        linha.deleted
          ? { indisponivel: "excluido" }
          : {
              titulo: estadoDoCurso.parse(JSON.parse(linha.state)).name,
              situacao: null,
              destino: `/estudos?curso=${linha.id}`,
            },
      ]),
    );
  },
};
/** Só o nome do curso: matérias e aulas têm sua própria navegação. */
const cursoNaBusca: FonteDeBusca = {
  tipo: "curso",
  grupo: "Cursos",
  ordem: 5,
  soNoAplicativo: true,
  capacidadeDoAplicativo: "conta.ler",
  destino: { tela: "/estudos", parametro: "curso" },
  async ler({ banco, titular }, ids) {
    if (!ids.length) return [];
    const { rows } =
      await sql<Linha>`SELECT id, version, state, deleted, changed_at, changed_channel
      FROM study_courses WHERE owner_id=${titular} AND NOT deleted AND id=ANY(${[...ids]}::uuid[])`.execute(
        banco,
      );
    return rows.map((lida) => ({
      id: lida.id as Id,
      titulo: estadoDoCurso.parse(JSON.parse(lida.state)).name,
      texto: "",
      origem: null,
      mudadoEm: instante(new Date(lida.changed_at).toISOString()),
    }));
  },
  async listar({ banco, titular }, depois, limite) {
    const { rows } = await sql<{ id: Id }>`SELECT id FROM study_courses
      WHERE owner_id=${titular} AND NOT deleted AND (${depois}::uuid IS NULL OR id > ${depois}::uuid)
      ORDER BY id LIMIT ${limite}`.execute(banco);
    return rows.map(({ id }) => id);
  },
};

export const estudosNoServidor = definirServidor({
  id: "estudos",
  busca: {
    fontes: [cursoNaBusca],
    recusados: [
      {
        tipo: "plano_de_estudos",
        motivo:
          "O plano é aberto no curso e contém a distribuição de sessões, não um nome próprio.",
      },
      {
        tipo: "sessao_de_estudos",
        motivo: "Sessões são compromissos da Agenda e não duplicam conteúdo na busca.",
      },
    ],
  },
  vinculaveis: [cursoVinculavel],
  desativacao: SO_COMANDOS_E_BLOCOS,
  inventario: [
    inventarioDasSessoes,
    inventarioDasLigacoes,
    {
      tabela: "public.study_preferences",
      colunas: {
        owner_id: "identificacao",
        selected: "tecnico",
        version: "tecnico",
        changed_at: "tecnico",
        changed_channel: "tecnico",
      },
      guarda: "O último curso que você abriu.",
      para: "Voltar ao curso que você estava vendo.",
      prazo: "Enquanto a conta existir.",
      recebe: ["hospedagem", "banco"],
    },
    {
      tabela: "public.study_courses",
      colunas: {
        owner_id: "identificacao",
        id: "tecnico",
        version: "tecnico",
        state: "texto",
        deleted: "tecnico",
        created_at: "tecnico",
        changed_at: "tecnico",
        changed_channel: "tecnico",
      },
      guarda: "Seus cursos, matérias, aulas e provas.",
      para: "Organizar seus estudos e mostrar o progresso pelas aulas.",
      prazo: "Enquanto a conta existir.",
      recebe: ["hospedagem", "banco"],
    },
    inventarioDoPlano,
  ],
  comandos: {
    ...comandosDasSessoes,
    ligarEstudoAoHabito: comandoDeLigacao(),
    aceitarCurso,
    editarCurso,
    excluirCurso,
    restaurarCurso,
    selecionarCurso,
    ...comandosDoPlano,
  },
  consultas: {
    ...consultasDasSessoes,
    ligacoesDeHabito: consultaDasLigacoes,
    habitosParaEstudos: consultaDosHabitos(),
    preferenciaDeEstudos: {
      soNoAplicativo: true,
      capacidadeDoAplicativo: "conta.ler",
      entrada: semEntrada,
      carregar: preferencia,
      montar: (lida) => ({ version: lida?.version ?? 1, selected: lida?.selected ?? null }),
    },
    cursos: {
      soNoAplicativo: true,
      capacidadeDoAplicativo: "conta.ler",
      entrada: semEntrada,
      async carregar(contexto) {
        return (
          await sql<Linha>`SELECT id, version, state, deleted, changed_at, changed_channel FROM study_courses WHERE owner_id = ${contexto.titular} AND NOT deleted ORDER BY id`.execute(
            contexto.banco,
          )
        ).rows;
      },
      montar: (items) => ({ items }),
    },
    curso: {
      soNoAplicativo: true,
      capacidadeDoAplicativo: "conta.ler",
      entrada: cursoPedido,
      carregar: (contexto, { id }) => linha(contexto, id as Id),
      montar: (lido) => (lido && !lido.deleted ? lido : null),
    },
    ...consultasDoPlano,
  },
  copia: [
    copiaDasSessoes,
    copiaDasLigacoes,
    { tipo: "curso", consulta: "cursos", vista: "sync_study_courses" },
    {
      tipo: "preferencia_estudos",
      consulta: "preferenciaDeEstudos",
      vista: "sync_study_preferences",
    },
    copiaDoPlano,
  ],
  dadosDaConta: {
    leitura: {
      ...dadosDasSessoes.leitura,
      ...dadosDasLigacoes.leitura,
      preferencia: {
        titulo: "Curso aberto",
        arquivo: "curso-aberto",
        campos: { selected: { rotulo: "Identificador do curso" } },
      },
      cursos: {
        titulo: "Cursos",
        arquivo: "cursos",
        campos: { state: { rotulo: "Curso, matérias e aulas" }, deleted: { rotulo: "Excluído" } },
      },
      ...dadosDoPlano.leitura,
    },
    async exportar(contexto) {
      const escolhida = await preferencia(contexto);
      return {
        preferencia: escolhida ? [{ selected: escolhida.selected }] : [],
        cursos: (
          await sql`SELECT id, version, state, deleted FROM study_courses WHERE owner_id = ${contexto.titular} ORDER BY id`.execute(
            contexto.banco,
          )
        ).rows,
        planos: await dadosDoPlano.exportar(contexto),
        sessoes: await dadosDasSessoes.exportar(contexto),
        habitos_dos_cursos: await dadosDasLigacoes.exportar(contexto),
      };
    },
    async excluirDoTitular(contexto) {
      await dadosDasSessoes.excluirDoTitular(contexto);
      await dadosDasLigacoes.excluirDoTitular(contexto);
      await dadosDoPlano.excluirDoTitular(contexto);
      await sql`DELETE FROM study_preferences WHERE owner_id = ${contexto.titular}`.execute(
        contexto.banco,
      );
      await sql`DELETE FROM study_courses WHERE owner_id = ${contexto.titular}`.execute(
        contexto.banco,
      );
    },
  },
});

/** Com a porta que a montagem liga, concluir a sessão conta no hábito do curso (ADR 0133). */
export function criarEstudosNoServidor({ habitos }: { habitos: HabitosDoEstudo }) {
  return {
    ...estudosNoServidor,
    comandos: {
      ...estudosNoServidor.comandos,
      ...comHabitoDoCurso(comandosDasSessoes, habitos),
      ligarEstudoAoHabito: comandoDeLigacao(habitos),
    },
    consultas: {
      ...estudosNoServidor.consultas,
      habitosParaEstudos: consultaDosHabitos(habitos),
    },
  };
}
