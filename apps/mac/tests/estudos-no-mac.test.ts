// @vitest-environment node
/** Estudos com Notas, Hábitos, Projetos e Tarefas como a janela do app local os monta. */
import { type Comando, criarOperacao, type PortaDeDados } from "@app/cliente/dados";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pastaEmMemoria } from "../../../modules/notas/tests/pasta-em-memoria.ts";
import { ponteEmMemoria } from "../../../modules/notas/tests/ponte-em-memoria.ts";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import { abrirDadosDoMac, ids, relogio } from "../local/pagina/dados.ts";

const contract = "ponte-mac/v1";
// O relógio fica parado numa segunda-feira de manhã no fuso dos testes.
const AGORA = "2026-03-15T20:00:00Z";
const HOJE = "2026-03-16";
const PROVA = "2026-03-24";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(AGORA));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** O banco e a pasta das notas atrás da mesma ponte. */
function aparelho() {
  const disco = armazemDoMac();
  const pasta = pastaEmMemoria();
  // Os avisos da pasta chegam pela janela, que o teste não tem.
  const janela = new EventTarget();
  vi.stubGlobal("addEventListener", janela.addEventListener.bind(janela));
  vi.stubGlobal("removeEventListener", janela.removeEventListener.bind(janela));
  const notas = ponteEmMemoria(pasta, janela);
  const postMessage = async (mensagem: unknown) => {
    const pedido = mensagem as {
      type?: string;
      action: string;
      revisao: string;
      mudancas: Parameters<typeof disco.porta.gravar>[1];
    };
    if (pedido.type === "notas") return notas.canal.postMessage(mensagem);
    if (pedido.action === "motorGravar") {
      const revisao = await disco.porta.gravar(pedido.revisao, pedido.mudancas);
      return { contract, ok: true, data: { revisao } };
    }
    const { revisao, linhas } = await disco.porta.carregar();
    return { contract, ok: true, data: { revisao, linhas, proxima: null } };
  };
  return { pasta, abrir: () => abrirDadosDoMac(undefined, { postMessage }) };
}

const operacao = (
  command: string,
  entity_id: string,
  observed_version: number | null,
  changes: Comando["changes"],
) => criarOperacao({ command, entity_id, observed_version, changes }, { ids, relogio });

const enviar = (dados: PortaDeDados, ...pedido: Parameters<typeof operacao>) =>
  dados.enviar(operacao(...pedido));

function novoCurso(extra: { project_id?: string; notebook_id?: string } = {}) {
  const materia = ids.novo();
  const aulas = [ids.novo(), ids.novo()] as const;
  const state = JSON.stringify({
    name: "Curso inventado",
    project_id: null,
    notebook_id: null,
    subjects: [
      {
        id: materia,
        name: "Matéria inventada",
        subject: "",
        status: "a_comecar",
        icon: "book",
        exam_name: "Prova",
        exam_on: PROVA,
        lessons: aulas.map((id, ordem) => ({
          id,
          name: `Aula ${ordem + 1}`,
          minutes: 30,
          completed: false,
        })),
      },
    ],
    ...extra,
  });
  return { id: ids.novo(), materia, aulas, state };
}

const aceite = (curso: ReturnType<typeof novoCurso>, caderno: string | null = null) =>
  operacao("aceitarCurso", curso.id, null, {
    state: { next: curso.state },
    notebook_name: { next: caderno },
  });

const itens = async (dados: PortaDeDados, nome: string) =>
  ((await dados.consultar(nome)) as { items: { id: string; name?: string }[] }).items;

const estudada = (curso: ReturnType<typeof novoCurso>) =>
  JSON.stringify({
    course_id: curso.id,
    subject_id: curso.materia,
    lesson_id: curso.aulas[0],
    plan_id: null,
    planned_id: null,
    day: HOJE,
    status: "concluida",
    accumulated_ms: 0,
    started_at: null,
    minutes: 25,
    complete_lesson: false,
    note: "",
  });

describe("Estudos no app local", () => {
  it("cria o caderno junto do curso, e o pedido repetido não cria outro", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const caderno = ids.novo();
    const pedido = aceite(novoCurso({ notebook_id: caderno }), "Caderno inventado");
    const primeiro = await dados.enviar(pedido);
    expect(primeiro).toMatchObject({ result: "applied", version: 1 });
    expect(await um.abrir().enviar(pedido)).toEqual(primeiro);
    expect(await itens(dados, "cadernos")).toMatchObject([
      { id: caderno, name: "Caderno inventado" },
    ]);
    expect(await itens(dados, "cursos")).toHaveLength(1);
  });

  it("não cria o curso quando o caderno não entra, e o reenvio completa os dois", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const caderno = ids.novo();
    const pedido = aceite(novoCurso({ notebook_id: caderno }), "Caderno inventado");
    um.pasta.situar("ausente");
    const tentativa = await dados.enviar(pedido).then(
      ({ result }) => result,
      () => "falhou",
    );
    expect(tentativa).not.toBe("applied");
    expect(await itens(dados, "cursos")).toEqual([]);

    um.pasta.situar("disponivel");
    expect(await dados.enviar(pedido)).toMatchObject({ result: "applied" });
    expect(await itens(dados, "cursos")).toHaveLength(1);
    expect(await itens(dados, "cadernos")).toMatchObject([{ id: caderno }]);
  });

  it("conta a sessão no hábito, e o hábito arquivado não recebe mais", async () => {
    const dados = aparelho().abrir();
    const habito = ids.novo();
    await enviar(dados, "criarHabito", habito, null, {
      name: { next: "Hábito inventado" },
      weekly_target: { next: 3 },
      icon: { next: "target" },
    });
    const curso = novoCurso();
    await dados.enviar(aceite(curso));
    expect(
      await enviar(dados, "ligarEstudoAoHabito", curso.id, 1, {
        habit_id: { seen: null, next: habito },
      }),
    ).toMatchObject({ result: "applied" });
    const doHabito = async () => {
      const { habitos } = (await dados.consultar("rotinaDeHabitos")) as {
        habitos: { version: number; estudo?: string[] }[];
      };
      return habitos[0] as (typeof habitos)[number];
    };
    const registrar = (id: string) =>
      enviar(dados, "registrarSessaoEstudo", id, null, { state: { next: estudada(curso) } });

    const primeira = ids.novo();
    expect(await registrar(primeira)).toMatchObject({ result: "applied" });
    expect((await doHabito()).estudo).toEqual([HOJE]);

    const { version } = await doHabito();
    expect(
      await enviar(dados, "arquivarHabito", habito, version, {
        archived: { seen: false, next: true },
      }),
    ).toMatchObject({ result: "applied" });
    expect(await itens(dados, "habitosParaEstudos")).toEqual([]);
    // A sessão entra, sem contar no arquivado.
    expect(await registrar(ids.novo())).toMatchObject({ result: "applied" });

    const feita = (await dados.consultar("sessoesDeEstudo")) as {
      items: { id: string; version: number; state: string }[];
    };
    const { state } = feita.items.find(({ id }) => id === primeira) as (typeof feita.items)[number];
    const next = JSON.stringify({ ...JSON.parse(state), status: "desfeita" });
    expect(
      await enviar(dados, "desfazerSessaoEstudo", primeira, 1, { state: { seen: state, next } }),
    ).toMatchObject({ result: "applied" });
    // Se a segunda tivesse contado, o dia continuaria marcado.
    expect((await doHabito()).estudo ?? []).toEqual([]);
  });

  it("liga ao projeto, ocupa a agenda própria e entra nas tarefas do dia", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const projeto = ids.novo();
    await enviar(dados, "criarProjeto", projeto, null, { name: { next: "Varanda" } });
    const curso = novoCurso({ project_id: projeto });
    expect(await dados.enviar(aceite(curso))).toMatchObject({ result: "applied" });
    expect(await dados.consultar("projetos")).toMatchObject({
      projetos: [{ id: projeto, progresso: { base: "aulas", contam: 2, concluidas: 0 } }],
    });
    expect(await dados.consultar("registrosVinculaveis", { id: projeto })).toMatchObject({
      tipos: [{ tipo: "curso" }, { tipo: "compromisso" }, { tipo: "nota" }],
    });

    const janela = {
      course_id: curso.id,
      subject_id: curso.materia,
      exam_on: PROVA,
      minutes_per_day: 60,
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      from: 1080,
      to: 1320,
      removed: [],
    };
    const previa = (await dados.consultar("previaDoPlano", {
      pedido: JSON.stringify({ ...janela, plan_id: null }),
    })) as { sessions: ({ title: string; date: string } & Record<string, unknown>)[] };
    const sessions = previa.sessions.map(({ title: _titulo, ...uma }) => ({
      id: ids.novo(),
      ...uma,
    }));
    const state = JSON.stringify({ ...janela, sessions });
    expect(
      await enviar(dados, "aceitarPlano", ids.novo(), null, { state: { next: state } }),
    ).toMatchObject({ result: "applied" });

    const reaberto = um.abrir();
    const semana = await reaberto.consultar("semanaDaAgenda", {});
    expect(JSON.stringify(semana)).toContain(previa.sessions[0]?.title);

    const deHoje = sessions.filter(({ date }) => date === HOJE).map(({ id }) => id);
    expect(deHoje.length).toBeGreaterThan(0);
    const daOrigem = async (consulta: string) => {
      const { tarefas } = (await reaberto.consultar(consulta)) as {
        tarefas: { id: string; source?: { id: string } }[];
      };
      return tarefas
        .filter(({ source }) => source?.id === "estudos")
        .map(({ id }) => id)
        .sort();
    };
    for (const consulta of ["listaDeTarefas", "tarefasDeHoje", "tarefasDoSeuDia"])
      expect(await daOrigem(consulta)).toEqual(deHoje.sort());
  });
});
