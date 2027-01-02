/** Estudos gravado no aparelho pelo executor comum, sem serviço e sem Google. Só dados inventados. */
import { randomFillSync } from "node:crypto";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import { relogioControlado } from "@app/base/relogio";
import { type DiaCivil, fuso, instante } from "@app/base/tempo";
import { type Comando, criarOperacao, type PortaDeDados } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import type { AreaLocal } from "@app/sync/area";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import { montarAreaDeAgenda } from "../../agenda/local.ts";
import { montarAreaDeProjetos } from "../../projetos/local.ts";
import { ID_DA_PREFERENCIA_DE_ESTUDOS } from "../dominio.ts";
import {
  aulasPorProjetoNoApp,
  cursoVinculavelNoApp,
  type HabitosNoAparelho,
  montarAreaDeEstudos,
  origemDeEstudosNoApp,
} from "../local.ts";

const CONTA = "00000000-0000-7000-8000-000000000001";
const SP = "America/Sao_Paulo";
const HOJE = "2026-03-16";
const PROVA = "2026-03-24";

/** Faz o papel de Hábitos. Grava na mesma transação de quem chama, como o de verdade. */
function habitosDeMentira() {
  const HABITO = "01990000-0000-7000-8000-0000000000aa" as Id;
  const falha = { ligada: false };
  const porta: HabitosNoAparelho = {
    opcoes: () => [{ id: HABITO, nome: "Hábito inventado" }],
    recebe: (_leitura, habito) => habito === HABITO,
    contribuicaoDe(leitura, referencia) {
      const lida = leitura.registro("contribuicao_de_mentira", referencia);
      return lida ? (lida.fields as unknown as { habito: Id; dia: DiaCivil }) : null;
    },
    registrar(escrita, { referencia, habito, dia }) {
      if (falha.ligada) throw new Error("Falha inventada.");
      escrita.gravar({
        type: "contribuicao_de_mentira",
        entity_id: referencia,
        version: 1,
        fields: { habito, dia },
      });
    },
    retirar: (escrita, referencia) => escrita.apagar("contribuicao_de_mentira", referencia),
  };
  return { HABITO, falha, porta };
}

/** Só para o teste olhar o que ficou gravado e o que a origem de tarefas entrega. */
const sonda: AreaLocal = {
  consultas: {
    gravados: {
      entrada: z.strictObject({ tipo: z.string() }),
      carregar: (leitura, { tipo }: { tipo: string }) =>
        leitura.registros(tipo).map(({ entity_id, fields }) => ({ id: entity_id, ...fields })),
      montar: (itens) => ({ itens }),
    },
    tarefasDeEstudo: {
      entrada: z.strictObject({}),
      carregar: (leitura, _entrada, momento) => origemDeEstudosNoApp.listar(leitura, momento),
      montar: (itens) => ({ itens }),
    },
  },
  comandos: {},
};

interface Linha {
  id: string;
  version: number;
  state: string;
}

interface Previa {
  status: string;
  sessions: ({ title: string } & Record<string, unknown>)[];
}

function aparelho(disco = armazemDoMac()) {
  // Segunda-feira, 11h em São Paulo.
  const relogio = relogioControlado(instante("2026-03-16T14:00:00Z"));
  const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
  const habitos = habitosDeMentira();
  /** Cada chamada é o app aberto de novo, sobre o mesmo banco. */
  const abrir = () =>
    abrirDadosLocais({
      conta: CONTA,
      armazem: disco.porta,
      areas: [
        montarAreaDeAgenda(),
        montarAreaDeProjetos([cursoVinculavelNoApp], aulasPorProjetoNoApp),
        montarAreaDeEstudos({ habitos: habitos.porta }),
        sonda,
      ],
      relogio,
      fuso: () => fuso(SP),
    });
  const operacao = (
    command: string,
    entity_id: string,
    observed_version: number | null,
    changes: Comando["changes"] = {},
  ) => criarOperacao({ command, entity_id, observed_version, changes }, { ids, relogio });
  const enviar = (porta: PortaDeDados, ...pedido: Parameters<typeof operacao>) =>
    porta.enviar(operacao(...pedido));
  const itens = async <T = Linha>(porta: PortaDeDados, nome: string, parametros = {}) =>
    ((await porta.consultar(nome, parametros)) as { items: T[] }).items;
  const gravados = async (porta: PortaDeDados, tipo: string) =>
    ((await porta.consultar("gravados", { tipo })) as { itens: Record<string, unknown>[] }).itens;
  const contribuicoes = (porta: PortaDeDados) => gravados(porta, "contribuicao_de_mentira");

  function novoCurso(extra: { project_id?: string | null } = {}) {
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
  const aceitar = (porta: PortaDeDados, curso: ReturnType<typeof novoCurso>) =>
    enviar(porta, "aceitarCurso", curso.id, null, {
      state: { next: curso.state },
      notebook_name: { next: null },
    });
  async function curso(porta: PortaDeDados, extra: { project_id?: string | null } = {}) {
    const novo = novoCurso(extra);
    expect(await aceitar(porta, novo)).toMatchObject({ result: "applied", version: 1 });
    relogio.avancar(1000);
    return novo;
  }
  const doCurso = async (porta: PortaDeDados, id: string) =>
    (await porta.consultar("curso", { id })) as Linha;
  const ligarHabito = (porta: PortaDeDados, curso: string, habit_id: string | null, versao = 1) =>
    enviar(porta, "ligarEstudoAoHabito", curso, versao, {
      habit_id: { seen: null, next: habit_id },
    });

  const estado = (
    de: ReturnType<typeof novoCurso>,
    status: "andando" | "concluida",
    extra: object = {},
  ) =>
    JSON.stringify({
      course_id: de.id,
      subject_id: de.materia,
      lesson_id: de.aulas[0],
      plan_id: null,
      planned_id: null,
      day: HOJE,
      status,
      accumulated_ms: 0,
      started_at: status === "andando" ? relogio.agora() : null,
      minutes: status === "andando" ? null : 25,
      complete_lesson: false,
      note: "",
      ...extra,
    });
  const sessao = async (porta: PortaDeDados, id: string) =>
    (await itens(porta, "sessoesDeEstudo")).find((linha) => linha.id === id) as Linha;
  /** Muda a sessão sobre o que a tela leria agora. */
  async function mudar(porta: PortaDeDados, command: string, id: string, extra: object) {
    const { state, version } = await sessao(porta, id);
    const next = JSON.stringify({ ...JSON.parse(state), ...extra });
    return enviar(porta, command, id, version, { state: { seen: state, next } });
  }

  const janela = (de: ReturnType<typeof novoCurso>) => ({
    course_id: de.id,
    subject_id: de.materia,
    exam_on: PROVA,
    minutes_per_day: 60,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    from: 1080,
    to: 1320,
    removed: [] as string[],
  });
  const previa = async (porta: PortaDeDados, de: object, plan_id: string | null = null) =>
    (await porta.consultar("previaDoPlano", {
      pedido: JSON.stringify({ ...de, plan_id }),
    })) as Previa;
  const proposta = (de: object, lida: Previa) =>
    JSON.stringify({
      ...de,
      sessions: lida.sessions.map(({ title: _titulo, ...uma }) => ({ id: ids.novo(), ...uma })),
    });
  async function plano(porta: PortaDeDados, de: ReturnType<typeof novoCurso>) {
    const id = ids.novo();
    const state = proposta(janela(de), await previa(porta, janela(de)));
    expect(await enviar(porta, "aceitarPlano", id, null, { state: { next: state } })).toMatchObject(
      { result: "applied", version: 1 },
    );
    relogio.avancar(1000);
    return { id, state };
  }
  const doPlano = async (porta: PortaDeDados, id: string) =>
    (await porta.consultar("planoDeEstudos", { id })) as {
      version: number;
      sessions: { id: string; date: string; start: number; fixed: boolean; lesson_id: string }[];
    };
  /** Os compromissos que continuam na Agenda. */
  const naAgenda = async (porta: PortaDeDados) =>
    (await gravados(porta, "evento")).filter((evento) => !evento.deleted_at);

  return {
    relogio,
    ids,
    disco,
    habitos,
    abrir,
    operacao,
    enviar,
    itens,
    gravados,
    contribuicoes,
    novoCurso,
    aceitar,
    curso,
    doCurso,
    ligarHabito,
    estado,
    sessao,
    mudar,
    janela,
    previa,
    proposta,
    plano,
    doPlano,
    naAgenda,
  };
}

const excluir = { deleted: { seen: false, next: true } };
const restaurar = { deleted: { seen: true, next: false } };

describe("cursos no aparelho", () => {
  it("cria, edita, exclui e restaura, e reabre igual", async () => {
    const um = aparelho();
    const porta = um.abrir();
    const curso = await um.curso(porta);
    const lido = await um.doCurso(porta, curso.id);
    expect(lido).toMatchObject({ version: 1, state: curso.state, deleted: false });
    expect(lido).not.toHaveProperty("created_at");

    const novo = curso.state.replace("Curso inventado", "Outro nome");
    const editar = { state: { seen: curso.state, next: novo } };
    expect(await um.enviar(porta, "editarCurso", curso.id, 1, editar)).toMatchObject({
      result: "applied",
      version: 2,
    });
    // A tela que ainda via a versão 1 não passa por cima.
    expect(await um.enviar(porta, "editarCurso", curso.id, 1, editar)).toMatchObject({
      result: "conflict",
      code: "versao_antiga",
    });

    expect(await um.enviar(porta, "excluirCurso", curso.id, 2, excluir)).toMatchObject({
      result: "applied",
    });
    expect(await um.itens(porta, "cursos")).toEqual([]);
    expect(await um.itens(porta, "cursosExcluidos")).toMatchObject([{ id: curso.id }]);
    await expect(porta.consultar("curso", { id: curso.id })).rejects.toMatchObject({
      codigo: "nao_encontrado",
    });

    // Meses depois ele continua lá: não há prazo.
    um.relogio.avancar(400 * 24 * 60 * 60 * 1000);
    const reaberto = um.abrir();
    expect(await um.enviar(reaberto, "restaurarCurso", curso.id, 3, restaurar)).toMatchObject({
      result: "applied",
    });
    expect(await um.itens(reaberto, "cursos")).toMatchObject([{ id: curso.id, state: novo }]);
  });

  it("responde o mesmo recibo ao pedido repetido", async () => {
    const um = aparelho();
    const porta = um.abrir();
    const curso = um.novoCurso();
    const pedido = um.operacao("aceitarCurso", curso.id, null, {
      state: { next: curso.state },
      notebook_name: { next: null },
    });
    const primeiro = await porta.enviar(pedido);
    expect(await um.abrir().enviar(pedido)).toEqual(primeiro);
    expect(await um.itens(porta, "cursos")).toHaveLength(1);
  });

  it("recusa o caderno sem nome e o nome sem caderno", async () => {
    const um = aparelho();
    const porta = um.abrir();
    const curso = um.novoCurso();
    const recibo = await um.enviar(porta, "aceitarCurso", curso.id, null, {
      state: { next: curso.state },
      notebook_name: { next: "Caderno" },
    });
    expect(recibo).toMatchObject({ result: "rejected", message: expect.any(String) });
    expect(await um.itens(porta, "cursos")).toEqual([]);
  });

  it("liga o curso ao projeto, conta as aulas e não divide o projeto", async () => {
    const um = aparelho();
    const porta = um.abrir();
    const projeto = um.ids.novo();
    await um.enviar(porta, "criarProjeto", projeto, null, { name: { next: "Varanda" } });
    const curso = await um.curso(porta, { project_id: projeto });
    expect(await um.gravados(porta, "vinculo_de_projeto")).toHaveLength(1);
    expect(await porta.consultar("projetos")).toMatchObject({
      projetos: [{ id: projeto, progresso: { base: "aulas", contam: 2, concluidas: 0 } }],
    });

    const outro = um.novoCurso({ project_id: projeto });
    expect(await um.aceitar(porta, outro)).toMatchObject({ result: "rejected" });
    const semProjeto = um.novoCurso({ project_id: um.ids.novo() });
    expect(await um.aceitar(porta, semProjeto)).toMatchObject({ result: "rejected" });

    // O projeto escolhido não troca nem sai.
    const solto = curso.state.replace(`"project_id":"${projeto}"`, '"project_id":null');
    expect(
      await um.enviar(porta, "editarCurso", curso.id, 1, {
        state: { seen: curso.state, next: solto },
      }),
    ).toMatchObject({ result: "rejected" });
  });

  it("guarda o curso aberto e só aceita curso que existe", async () => {
    const um = aparelho();
    const porta = um.abrir();
    const escolher = (selected: string, versao: number) =>
      um.enviar(porta, "selecionarCurso", ID_DA_PREFERENCIA_DE_ESTUDOS, versao, {
        selected: { seen: null, next: selected },
      });
    expect(await porta.consultar("preferenciaDeEstudos")).toEqual({ version: 1, selected: null });
    expect(await escolher(um.ids.novo(), 1)).toMatchObject({ result: "rejected" });
    const curso = await um.curso(porta);
    expect(await escolher(curso.id, 1)).toMatchObject({ result: "applied", version: 2 });
    expect(await porta.consultar("preferenciaDeEstudos")).toEqual({
      version: 2,
      selected: curso.id,
    });
  });
});

describe("sessões no aparelho", () => {
  it("inicia, pausa, retoma e encerra, concluindo a aula junto", async () => {
    const um = aparelho();
    const porta = um.abrir();
    const curso = await um.curso(porta);
    await um.ligarHabito(porta, curso.id, um.habitos.HABITO);
    const id = um.ids.novo();
    await um.enviar(porta, "iniciarSessaoEstudo", id, null, {
      state: { next: um.estado(curso, "andando") },
    });
    const pausada = { status: "pausada", started_at: null, accumulated_ms: 60_000 };
    expect(await um.mudar(porta, "pausarSessaoEstudo", id, pausada)).toMatchObject({
      result: "applied",
    });
    expect(await um.contribuicoes(porta)).toEqual([]);
    const andando = { status: "andando", started_at: um.relogio.agora() };
    expect(await um.mudar(porta, "retomarSessaoEstudo", id, andando)).toMatchObject({
      result: "applied",
    });
    const fim = { status: "concluida", started_at: null, minutes: 25, complete_lesson: true };
    expect(await um.mudar(porta, "encerrarSessaoEstudo", id, fim)).toMatchObject({
      result: "applied",
    });

    expect(JSON.parse((await um.sessao(porta, id)).state).completed_at).toBe(um.relogio.agora());
    const lido = await um.doCurso(porta, curso.id);
    expect(lido.version).toBe(2);
    expect(JSON.parse(lido.state).subjects[0].lessons[0].completed).toBe(true);
    expect(await um.contribuicoes(porta)).toEqual([{ id, habito: um.habitos.HABITO, dia: HOJE }]);
  });

  it("não conta duas vezes o pedido repetido, e desfazer tira a contribuição", async () => {
    const um = aparelho();
    const porta = um.abrir();
    const curso = await um.curso(porta);
    await um.ligarHabito(porta, curso.id, um.habitos.HABITO);
    const id = um.ids.novo();
    const pedido = um.operacao("registrarSessaoEstudo", id, null, {
      state: { next: um.estado(curso, "concluida") },
    });
    const primeiro = await porta.enviar(pedido);
    expect(await um.abrir().enviar(pedido)).toEqual(primeiro);
    expect(await um.contribuicoes(porta)).toHaveLength(1);

    const antes = (await um.sessao(porta, id)).state;
    expect(await um.mudar(porta, "corrigirSessaoEstudo", id, { minutes: 40 })).toMatchObject({
      result: "applied",
    });
    expect(await um.contribuicoes(porta)).toHaveLength(1);
    // A correção feita sobre o que já mudou não entra.
    expect(
      await um.enviar(porta, "corrigirSessaoEstudo", id, 1, {
        state: { seen: antes, next: antes },
      }),
    ).toMatchObject({ result: "conflict", code: "versao_antiga" });

    const desfeita = { status: "desfeita" };
    expect(await um.mudar(porta, "desfazerSessaoEstudo", id, desfeita)).toMatchObject({
      result: "applied",
    });
    expect(await um.contribuicoes(porta)).toEqual([]);
  });

  it("não grava nada quando a falha vem no meio", async () => {
    const um = aparelho();
    const porta = um.abrir();
    const curso = await um.curso(porta);
    await um.ligarHabito(porta, curso.id, um.habitos.HABITO);
    const id = um.ids.novo();
    const pedido = um.operacao("registrarSessaoEstudo", id, null, {
      state: { next: um.estado(curso, "concluida", { complete_lesson: true }) },
    });
    um.habitos.falha.ligada = true;
    await expect(porta.enviar(pedido)).rejects.toThrow();
    expect(await um.itens(porta, "sessoesDeEstudo")).toEqual([]);
    expect((await um.doCurso(porta, curso.id)).version).toBe(1);

    um.habitos.falha.ligada = false;
    expect(await porta.enviar(pedido)).toMatchObject({ result: "applied" });
    expect(await um.contribuicoes(porta)).toHaveLength(1);
  });

  it("recusa a sessão de curso excluído, e as ligadas a ele continuam", async () => {
    const um = aparelho();
    const porta = um.abrir();
    const curso = await um.curso(porta);
    await um.ligarHabito(porta, curso.id, um.habitos.HABITO);
    const feita = um.ids.novo();
    await um.enviar(porta, "registrarSessaoEstudo", feita, null, {
      state: { next: um.estado(curso, "concluida") },
    });
    const aberta = um.ids.novo();
    await um.enviar(porta, "iniciarSessaoEstudo", aberta, null, {
      state: { next: um.estado(curso, "andando") },
    });
    await um.enviar(porta, "excluirCurso", curso.id, 1, excluir);

    const outra = await um.enviar(porta, "registrarSessaoEstudo", um.ids.novo(), null, {
      state: { next: um.estado(curso, "concluida") },
    });
    expect(outra).toMatchObject({ result: "rejected", code: "registro_indisponivel" });
    expect(await um.itens(porta, "sessoesDeEstudo")).toHaveLength(2);
    // A que estava aberta ainda encerra; sem curso, não há hábito em que contar.
    const fim = { status: "concluida", started_at: null, minutes: 5 };
    expect(await um.mudar(porta, "encerrarSessaoEstudo", aberta, fim)).toMatchObject({
      result: "applied",
    });
    expect(await um.contribuicoes(porta)).toMatchObject([{ id: feita }]);
    const desfeita = { status: "desfeita" };
    expect(await um.mudar(porta, "desfazerSessaoEstudo", feita, desfeita)).toMatchObject({
      result: "applied",
    });
    expect(await um.contribuicoes(porta)).toEqual([]);
  });

  it("segue estudando quando o hábito não recebe mais", async () => {
    const um = aparelho();
    const porta = um.abrir();
    const curso = await um.curso(porta);
    expect(await um.ligarHabito(porta, curso.id, um.ids.novo())).toMatchObject({
      result: "rejected",
      code: "habito_indisponivel",
    });
    expect(await um.ligarHabito(porta, curso.id, um.habitos.HABITO)).toMatchObject({
      result: "applied",
      version: 2,
    });
    expect(await um.itens(porta, "ligacoesDeHabito")).toEqual([
      { id: curso.id, version: 2, habit_id: um.habitos.HABITO },
    ]);
    expect(await um.itens(porta, "habitosParaEstudos")).toHaveLength(1);
  });
});

describe("planos no aparelho", () => {
  it("põe as sessões na Agenda própria e as mostra como tarefas do dia", async () => {
    const um = aparelho();
    const porta = um.abrir();
    const curso = await um.curso(porta);
    const plano = await um.plano(porta, curso);
    const lido = await um.doPlano(porta, plano.id);
    expect(lido.sessions.length).toBeGreaterThan(0);
    expect(await um.naAgenda(porta)).toHaveLength(lido.sessions.length);
    expect(await um.itens(porta, "planos")).toMatchObject([{ id: plano.id, version: 1 }]);

    const deHoje = lido.sessions.filter(({ date }) => date === HOJE);
    const { itens } = (await porta.consultar("tarefasDeEstudo")) as {
      itens: { tarefa: { id: string; status: string } }[];
    };
    expect(itens.map(({ tarefa }) => tarefa.id)).toEqual(deHoje.map(({ id }) => id));

    // Estudar a planejada a marca como feita, sem criar outra.
    const [primeira] = lido.sessions;
    const estado = um.estado(curso, "concluida", {
      lesson_id: primeira?.lesson_id,
      plan_id: plano.id,
      planned_id: primeira?.id,
    });
    expect(
      await um.enviar(porta, "registrarSessaoEstudo", um.ids.novo(), null, {
        state: { next: estado },
      }),
    ).toMatchObject({ result: "applied" });
    expect(await porta.consultar("tarefasDeEstudo")).toMatchObject({
      itens: deHoje.map(({ id }) => ({
        tarefa: { id, status: id === primeira?.id ? "done" : "open" },
      })),
    });
  });

  it("recusa o segundo plano da matéria e a prévia que a agenda já tomou", async () => {
    const um = aparelho();
    const porta = um.abrir();
    const curso = await um.curso(porta);
    const outro = await um.curso(porta);
    // As duas prévias saem antes de qualquer aceite, no mesmo horário.
    const doOutro = um.proposta(um.janela(outro), await um.previa(porta, um.janela(outro)));
    const plano = await um.plano(porta, curso);
    expect(
      await um.enviar(porta, "aceitarPlano", um.ids.novo(), null, { state: { next: plano.state } }),
    ).toMatchObject({ result: "rejected", message: "Esta matéria já tem um plano." });
    expect(
      await um.enviar(porta, "aceitarPlano", um.ids.novo(), null, { state: { next: doOutro } }),
    ).toMatchObject({ result: "rejected", code: "agenda_mudou" });
    expect(await um.itens(porta, "planos")).toHaveLength(1);
  });

  it("não repete o aceite nem os compromissos", async () => {
    const um = aparelho();
    const porta = um.abrir();
    const curso = await um.curso(porta);
    const state = um.proposta(um.janela(curso), await um.previa(porta, um.janela(curso)));
    const pedido = um.operacao("aceitarPlano", um.ids.novo(), null, { state: { next: state } });
    const primeiro = await porta.enviar(pedido);
    const quantos = (await um.naAgenda(porta)).length;
    expect(await um.abrir().enviar(pedido)).toEqual(primeiro);
    expect(await um.naAgenda(porta)).toHaveLength(quantos);
  });

  it("fixa, replaneja e exclui o plano com o que está por vir", async () => {
    const um = aparelho();
    const porta = um.abrir();
    const curso = await um.curso(porta);
    const plano = await um.plano(porta, curso);
    const { sessions } = await um.doPlano(porta, plano.id);
    const ultima = sessions.at(-1) as (typeof sessions)[number];
    const fixar = {
      session_id: { seen: null, next: ultima.id },
      fixed: { seen: false, next: true },
    };
    expect(await um.enviar(porta, "fixarSessao", plano.id, 1, fixar)).toMatchObject({
      result: "applied",
      version: 2,
    });

    const menos = { ...um.janela(curso), minutes_per_day: 30 };
    const state = um.proposta(menos, await um.previa(porta, menos, plano.id));
    const anterior = (await um.itens(porta, "planos"))[0] as Linha;
    const replanejar = { state: { seen: anterior.state, next: state } };
    expect(await um.enviar(porta, "replanejarPlano", plano.id, 2, replanejar)).toMatchObject({
      result: "applied",
      version: 3,
    });
    const depois = await um.doPlano(porta, plano.id);
    expect(depois.sessions.find(({ id }) => id === ultima.id)).toMatchObject({ fixed: true });
    expect(await um.naAgenda(porta)).toHaveLength(depois.sessions.length);

    expect(await porta.consultar("planoNaExclusaoDoCurso", { id: curso.id })).toMatchObject({
      plans: 1,
      staying: [{ date: ultima.date, start: ultima.start }],
    });
    expect(await um.enviar(porta, "excluirPlano", plano.id, 3, excluir)).toMatchObject({
      result: "applied",
    });
    expect(await um.itens(porta, "planos")).toEqual([]);
    // Remover o plano leva também a fixada; só a exclusão do curso a deixa na agenda.
    expect(await um.naAgenda(porta)).toEqual([]);
  });

  it("tira o plano junto do curso, e restaurar o curso não o traz de volta", async () => {
    const um = aparelho();
    const porta = um.abrir();
    const curso = await um.curso(porta);
    const plano = await um.plano(porta, curso);
    expect(await um.naAgenda(porta)).not.toEqual([]);
    await um.enviar(porta, "excluirCurso", curso.id, 1, excluir);
    expect(await um.itens(porta, "planos")).toEqual([]);
    expect(await um.naAgenda(porta)).toEqual([]);
    await expect(porta.consultar("planoDeEstudos", { id: plano.id })).rejects.toMatchObject({
      codigo: "nao_encontrado",
    });
    await um.enviar(porta, "restaurarCurso", curso.id, 2, restaurar);
    expect(await um.itens(porta, "planos")).toEqual([]);
  });

  it("apaga de vez só a pedido, e guarda as sessões estudadas", async () => {
    const um = aparelho();
    const porta = um.abrir();
    const curso = await um.curso(porta);
    const fica = await um.curso(porta);
    await um.plano(porta, curso);
    await um.ligarHabito(porta, curso.id, um.habitos.HABITO);
    const estudada = um.ids.novo();
    await um.enviar(porta, "registrarSessaoEstudo", estudada, null, {
      state: { next: um.estado(curso, "concluida") },
    });
    await um.enviar(porta, "excluirCurso", curso.id, 1, excluir);
    um.relogio.avancar(1000);

    const esvaziar = um.operacao("esvaziarCursosExcluidos", CONTA, null);
    expect(await porta.enviar(esvaziar)).toMatchObject({ result: "applied" });
    expect(await um.itens(porta, "cursosExcluidos")).toEqual([]);
    expect(await um.gravados(porta, "plano_de_estudos")).toEqual([]);
    expect(await um.gravados(porta, "habito_do_curso")).toEqual([]);
    expect(await um.itens(porta, "cursos")).toMatchObject([{ id: fica.id }]);
    expect(await um.itens(porta, "sessoesDeEstudo")).toMatchObject([{ id: estudada }]);
    expect(await um.contribuicoes(porta)).toHaveLength(1);
  });
});
