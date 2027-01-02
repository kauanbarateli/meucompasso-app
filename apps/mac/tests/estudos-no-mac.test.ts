// @vitest-environment node
/** Estudos com Notas, Hábitos, Projetos e Tarefas como a janela do app local os monta. */
import { montarAreaDeAgenda } from "@app/agenda/local";
import { fuso } from "@app/base/tempo";
import { type Comando, criarOperacao, type PortaDeDados } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { areaDeAjustes } from "@app/conta/local";
import { areaDeHabitos } from "@app/habitos/local";
import { montarAreaDeProjetos } from "@app/projetos/local";
import { montarAreaDeTarefas } from "@app/tarefas/local";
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
const ESTE_MAC = "00000000-0000-7000-8000-000000000001";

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
  return { disco, pasta, abrir: () => abrirDadosDoMac(undefined, { postMessage }) };
}

/** As áreas de quando o app ainda não tinha Estudos, sobre o mesmo banco. */
const antesDeEstudos = ({ porta }: ReturnType<typeof armazemDoMac>) =>
  abrirDadosLocais({
    conta: ESTE_MAC,
    armazem: porta,
    areas: [
      montarAreaDeTarefas({ excluidasVencem: false }),
      montarAreaDeAgenda(),
      areaDeAjustes(ESTE_MAC),
      areaDeHabitos(ESTE_MAC),
      montarAreaDeProjetos([]),
    ],
    relogio,
    fuso: () => fuso(Intl.DateTimeFormat().resolvedOptions().timeZone),
  });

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
  it("abre os dados guardados antes de Estudos sem mudar nada e aceita o primeiro curso", async () => {
    const um = aparelho();
    const antigo = antesDeEstudos(um.disco);
    const [tarefa, projeto, excluido] = [ids.novo(), ids.novo(), ids.novo()] as const;
    const [habito, evento] = [ids.novo(), ids.novo()] as const;
    const guardar = async (command: string, id: string, campos: Record<string, unknown>) => {
      const changes = Object.fromEntries(Object.entries(campos).map(([k, next]) => [k, { next }]));
      const pedido = enviar(antigo, command, id, null, changes as Comando["changes"]);
      expect(await pedido).toMatchObject({ result: "applied" });
    };
    await guardar("criarTarefa", tarefa, { title: "Regar", description: "", due_on: HOJE });
    await guardar("criarProjeto", projeto, { name: "Varanda" });
    await guardar("criarProjeto", excluido, { name: "Sótão" });
    await guardar("criarHabito", habito, { name: "Caminhar", weekly_target: 3, icon: "target" });
    await guardar("criarEvento", evento, {
      title: "Consulta",
      category: "personal",
      quando: {
        schedule: {
          date: HOJE,
          time: "10:00",
          time_zone: "America/Sao_Paulo",
          duration_minutes: 30,
        },
        recurrence: null,
      },
    });
    expect(await enviar(antigo, "excluirProjeto", excluido, 1, {})).toMatchObject({
      result: "applied",
    });

    const guardado = async () => (await um.disco.porta.carregar()).linhas;
    const antes = await guardado();
    const feitas = um.disco.gravacoes.length;
    const novo = um.abrir();
    const areas = ["listaDeTarefas", "projetos", "projetosExcluidos", "rotinaDeHabitos"] as const;
    const conferir = async (dados: PortaDeDados) => {
      const lido = Object.fromEntries(
        await Promise.all(areas.map(async (area) => [area, await dados.consultar(area)] as const)),
      );
      expect(lido).toMatchObject({
        listaDeTarefas: { tarefas: [{ id: tarefa, title: "Regar" }] },
        projetos: { projetos: [{ id: projeto, nome: "Varanda" }] },
        rotinaDeHabitos: { habitos: [{ id: habito }] },
      });
      expect(JSON.stringify(lido.projetosExcluidos)).toContain(excluido);
      expect(JSON.stringify(await dados.consultar("semanaDaAgenda", {}))).toContain(evento);
    };
    await conferir(novo);
    for (const vazia of ["cursos", "cursosExcluidos", "planos", "sessoesDeEstudo"])
      expect(await itens(novo, vazia)).toEqual([]);
    expect(um.disco.gravacoes).toHaveLength(feitas);
    expect(await guardado()).toEqual(antes);

    const curso = novoCurso({ project_id: projeto });
    expect(await novo.enviar(aceite(curso))).toMatchObject({ result: "applied", version: 1 });
    const reaberto = um.abrir();
    await conferir(reaberto);
    expect(await itens(reaberto, "cursos")).toMatchObject([{ id: curso.id }]);
  });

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

  it("um reenvio depois da exclusão não recria a pasta removida no Finder", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const course = novoCurso({ notebook_id: ids.novo() });
    const request = aceite(course, "Oficina");
    const receipt = await dados.enviar(request);
    expect(receipt.result).toBe("applied");
    const remove = { deleted: { seen: false, next: true } };
    expect((await enviar(dados, "excluirCurso", course.id, 1, remove)).result).toBe("applied");
    um.pasta.porFora.apagarPasta("Oficina");
    const reopened = um.abrir();
    expect(await itens(reopened, "cadernos")).toEqual([]);
    expect(await reopened.enviar(request)).toEqual(receipt);
    expect(await itens(reopened, "cadernos")).toEqual([]);
  });

  it("não deixa a pasta de um curso recusado pelo projeto ou pelo disco", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const notebook_id = ids.novo();
    const invalid = aceite(novoCurso({ notebook_id, project_id: ids.novo() }), "Sem projeto");
    expect((await dados.enviar(invalid)).result).not.toBe("applied");
    expect(await itens(dados, "cadernos")).toEqual([]);
    const request = aceite(novoCurso({ notebook_id }), "Caderno inventado");
    um.disco.falharNaProximaGravacao("no_meio");
    await expect(dados.enviar(request)).rejects.toThrow();
    expect(await itens(um.abrir(), "cadernos")).toEqual([]);
    expect(await itens(um.abrir(), "cursos")).toEqual([]);
  });

  it("retoma o caderno se o disco das notas sair após a gravação do curso", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const notebook_id = ids.novo();
    const request = aceite(novoCurso({ notebook_id }), "Aulas");
    const write = um.disco.porta.gravar;
    um.disco.porta.gravar = async (revision, changes) => {
      const result = await write(revision, changes);
      if (changes.some((c) => c.tipo === "gravar" && c.id.startsWith("copia.curso~")))
        um.pasta.situar("ausente");
      return result;
    };
    await expect(dados.enviar(request)).rejects.toMatchObject({ codigo: "caderno_pendente" });
    expect(await itens(dados, "cursos")).toHaveLength(1);
    um.pasta.situar("disponivel");
    const reopened = um.abrir();
    expect(await reopened.enviar(request)).toMatchObject({ result: "applied" });
    expect(await itens(reopened, "cursos")).toHaveLength(1);
    expect(await itens(reopened, "cadernos")).toMatchObject([{ id: notebook_id }]);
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
      tipos: [
        { tipo: "curso" },
        { tipo: "compromisso" },
        { tipo: "livro" },
        { tipo: "serie" },
        { tipo: "filme" },
        { tipo: "nota" },
      ],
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
