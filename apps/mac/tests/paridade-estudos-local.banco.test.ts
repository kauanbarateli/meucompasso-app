/**
 * O mesmo envelope no serviço e no app local, com o mesmo relógio: o recibo, ou a recusa, e as
 * leituras de Estudos, com o que elas mexem em Hábitos e Projetos, têm de sair iguais. Só dados
 * inventados.
 */
import { montarAreaDeAgenda } from "@app/agenda/local";
import { diaCivilDe, fuso } from "@app/base/tempo";
import type { Comando, Operacao } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { aceitar } from "@app/conta/servidor";
import {
  aulasPorProjetoNoApp,
  cursoVinculavelNoApp,
  montarAreaDeEstudos,
} from "@app/estudos/local";
import { areaDeHabitos, contribuicoesNoAparelho } from "@app/habitos/local";
import { montarAreaDeProjetos } from "@app/projetos/local";
import type { Recibo } from "@app/sync/protocolo";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ID_DA_PREFERENCIA_DE_ESTUDOS } from "../../../modules/estudos/dominio.ts";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import { textosAtuais } from "../../web/legal/textos.ts";
import { CONTA, MODULOS } from "../../web/servidor/montagem.ts";

const ZONA = "America/Sao_Paulo";
const PROVA = "2026-03-24";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterAll(() => ambiente?.fechar());

/** O número da mudança e o canal são de cada lado; o resto do recibo é o mesmo. */
const comparavel = ({ change_number, last_change, ...recibo }: Recibo) => ({
  ...recibo,
  gravou: change_number !== null,
  last_change: last_change && { at: last_change.at },
});

const visto = (campo: string, seen: unknown, next: unknown) =>
  ({ [campo]: { seen, next } }) as Comando["changes"];
const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(campos).map(([nome, next]) => [nome, { next }]),
  ) as Comando["changes"];
const excluir = visto("deleted", false, true);
const restaurar = visto("deleted", true, false);

/** O canal é o de quem gravou, `web` no serviço e `mac` aqui: fica fora da comparação. */
const semCanal = (dados: unknown) =>
  JSON.parse(
    JSON.stringify(dados, (chave, valor) => (chave === "changed_channel" ? undefined : valor)),
  );

async function doisLados() {
  const pessoa: Pessoa = await ambiente.pessoa({ fuso: ZONA });
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  const local = abrirDadosLocais({
    conta: pessoa.titular,
    armazem: armazemDoMac().porta,
    areas: [
      montarAreaDeAgenda(),
      areaDeHabitos(pessoa.titular),
      montarAreaDeEstudos({ habitos: contribuicoesNoAparelho }),
      montarAreaDeProjetos([cursoVinculavelNoApp], aulasPorProjetoNoApp),
    ],
    relogio: ambiente.relogio,
    fuso: () => fuso(ZONA),
  });
  const cursos = new Set<string>();
  const planos = new Set<string>();
  const projetos = new Set<string>();
  const resultados: string[] = [];
  const hoje = () => diaCivilDe(ambiente.relogio.agora(), fuso(ZONA));

  async function noAparelho(pedido: () => Promise<unknown>) {
    try {
      return { resposta: await pedido(), codigo: null };
    } catch (erro) {
      return { resposta: null, codigo: (erro as { codigo: string }).codigo };
    }
  }

  async function mesmaConsulta(nome: string, parametros: Record<string, string> = {}) {
    const servidor = await pessoa.consulta(nome, parametros);
    const aqui = await noAparelho(() => local.consultar(nome, parametros));
    if (servidor.status === 200) {
      expect(aqui.codigo, nome).toBeNull();
      expect({ nome, parametros, dados: semCanal(aqui.resposta) }).toEqual({
        nome,
        parametros,
        dados: semCanal(servidor.corpo.data),
      });
    } else {
      expect({ nome, parametros, codigo: aqui.codigo }).toEqual({
        nome,
        parametros,
        codigo: servidor.corpo.error.code,
      });
    }
  }

  async function mesmasConsultas() {
    for (const nome of [
      "preferenciaDeEstudos",
      "cursos",
      "ligacoesDeHabito",
      "habitosParaEstudos",
      "sessoesDeEstudo",
      "planos",
      "rotinaDeHabitos",
      "projetos",
    ])
      await mesmaConsulta(nome);
    for (const id of cursos) {
      await mesmaConsulta("curso", { id });
      await mesmaConsulta("planoNaExclusaoDoCurso", { id });
    }
    for (const id of planos) await mesmaConsulta("planoDeEstudos", { id });
    for (const id of projetos) await mesmaConsulta("detalheDoProjeto", { id });
  }

  async function enviar(envelope: Record<string, unknown>) {
    const servidor = await pessoa.enviar(envelope);
    const aqui = await noAparelho(() => local.enviar(envelope as unknown as Operacao));
    const { command } = envelope;
    if (servidor.corpo.receipt) {
      expect({ command, codigo: aqui.codigo }).toEqual({ command, codigo: null });
      expect({ command, ...comparavel(aqui.resposta as Recibo) }).toEqual({
        command,
        ...comparavel(servidor.corpo.receipt),
      });
    } else {
      expect({ command, codigo: aqui.codigo }).toEqual({
        command,
        codigo: servidor.corpo.error.code,
      });
    }
    resultados.push(servidor.corpo.receipt?.result ?? servidor.corpo.error.code);
    await mesmasConsultas();
    ambiente.relogio.avancar(1000);
  }

  async function passo(
    command: string,
    entity_id: string,
    observed_version: number | null,
    changes: Comando["changes"] = {},
  ) {
    const envelope = pessoa.envelope(command, { entity_id, observed_version, changes });
    await enviar(envelope);
    return envelope;
  }

  /** A prévia vai no corpo do pedido: o serviço não a aceita no endereço. */
  async function mesmaPrevia(janela: object, plan_id: string | null = null) {
    const pedido = JSON.stringify({ ...janela, plan_id });
    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/previaDoPlano`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ pedido }),
      }),
    );
    expect(resposta.status).toBe(200);
    const doServico = (await resposta.json()).data as {
      sessions: ({ title: string } & Record<string, unknown>)[];
    };
    expect(await local.consultar("previaDoPlano", { pedido })).toEqual(doServico);
    const sessions = doServico.sessions.map(({ title: _titulo, ...uma }) => ({
      id: ambiente.novoId(),
      ...uma,
    }));
    return { sessions, state: JSON.stringify({ ...janela, sessions }) };
  }

  function curso(project_id: string | null = null) {
    const id = ambiente.novoId();
    cursos.add(id);
    const materia = ambiente.novoId();
    const aulas = [ambiente.novoId(), ambiente.novoId()] as const;
    const state = JSON.stringify({
      name: "Curso inventado",
      project_id,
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
          lessons: aulas.map((aula, ordem) => ({
            id: aula,
            name: `Aula ${ordem + 1}`,
            minutes: 30,
            completed: false,
          })),
        },
      ],
    });
    return { id, materia, aulas, state };
  }

  const aceiteDe = (de: ReturnType<typeof curso>) =>
    passo("aceitarCurso", de.id, null, novos({ state: de.state, notebook_name: null }));

  /** O estado do curso e da sessão como o serviço os entrega agora. */
  async function doServico(consulta: string, id: string) {
    const { items } = (await pessoa.consulta(consulta)).corpo.data as {
      items: { id: string; version: number; state: string }[];
    };
    return items.find((item) => item.id === id) as (typeof items)[number];
  }

  const estado = (
    de: ReturnType<typeof curso>,
    status: "andando" | "concluida",
    extra: object = {},
  ) =>
    JSON.stringify({
      course_id: de.id,
      subject_id: de.materia,
      lesson_id: de.aulas[0],
      plan_id: null,
      planned_id: null,
      day: hoje(),
      status,
      accumulated_ms: 0,
      started_at: status === "andando" ? ambiente.relogio.agora() : null,
      minutes: status === "andando" ? null : 25,
      complete_lesson: false,
      note: "",
      ...extra,
    });

  async function mudar(command: string, id: string, extra: object) {
    const { state, version } = await doServico("sessoesDeEstudo", id);
    const next = JSON.stringify({ ...JSON.parse(state), ...extra });
    return passo(command, id, version, visto("state", state, next));
  }

  const janela = (de: ReturnType<typeof curso>) => ({
    course_id: de.id,
    subject_id: de.materia,
    exam_on: PROVA,
    minutes_per_day: 60,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    from: 1080,
    to: 1320,
    removed: [] as string[],
  });

  async function habito() {
    const id = ambiente.novoId();
    await passo(
      "criarHabito",
      id,
      null,
      novos({ name: "Hábito inventado", weekly_target: 3, icon: "target" }),
    );
    return id;
  }

  const versaoDoHabito = async () =>
    (await pessoa.consulta("rotinaDeHabitos")).corpo.data.habitos[0].version as number;

  /** Igualdade entre duas recusas não prova nada: cada cenário diz quantos envios valeram. */
  const aplicados = () => resultados.filter((resultado) => resultado === "applied").length;
  const recusas = () => resultados.filter((resultado) => resultado !== "applied");

  return {
    enviar,
    passo,
    mesmaPrevia,
    curso,
    aceiteDe,
    doServico,
    estado,
    mudar,
    janela,
    habito,
    versaoDoHabito,
    planos,
    projetos,
    aplicados,
    recusas,
  };
}

describe("Estudos no app local e no serviço", () => {
  it("criam, editam, escolhem, excluem e restauram o curso igual", async () => {
    const um = await doisLados();
    const a = um.curso();
    const aceite = await um.aceiteDe(a);
    await um.enviar(aceite);
    await um.enviar({ ...aceite, changes: novos({ state: "{}", notebook_name: null }) });

    const renomeado = a.state.replace("Curso inventado", "Outro nome");
    await um.passo("editarCurso", a.id, 1, visto("state", a.state, renomeado));
    await um.passo("editarCurso", a.id, 1, visto("state", a.state, renomeado));
    await um.passo("selecionarCurso", ID_DA_PREFERENCIA_DE_ESTUDOS, 1, {
      selected: { seen: null, next: a.id },
    });
    await um.passo("selecionarCurso", ID_DA_PREFERENCIA_DE_ESTUDOS, 2, {
      selected: { seen: a.id, next: ambiente.novoId() },
    });

    await um.passo("excluirCurso", a.id, 2, excluir);
    await um.passo("excluirCurso", a.id, 3, excluir);
    await um.passo("editarCurso", a.id, 3, visto("state", renomeado, a.state));
    await um.passo("restaurarCurso", a.id, 3, restaurar);
    await um.passo("restaurarCurso", a.id, 3, restaurar);
    expect(um.aplicados()).toBeGreaterThanOrEqual(5);
    expect(um.recusas().length).toBeGreaterThanOrEqual(3);
  });

  it("estudam e contam no hábito igual", async () => {
    const um = await doisLados();
    const habito = await um.habito();
    const a = um.curso();
    await um.aceiteDe(a);
    await um.passo("ligarEstudoAoHabito", a.id, 1, visto("habit_id", null, ambiente.novoId()));
    await um.passo("ligarEstudoAoHabito", a.id, 1, visto("habit_id", null, habito));

    const sessao = ambiente.novoId();
    await um.passo("iniciarSessaoEstudo", sessao, null, novos({ state: um.estado(a, "andando") }));
    await um.mudar("pausarSessaoEstudo", sessao, {
      status: "pausada",
      started_at: null,
      accumulated_ms: 60_000,
    });
    await um.mudar("retomarSessaoEstudo", sessao, {
      status: "andando",
      started_at: ambiente.relogio.agora(),
    });
    await um.mudar("encerrarSessaoEstudo", sessao, {
      status: "concluida",
      started_at: null,
      minutes: 25,
      complete_lesson: true,
    });
    await um.mudar("corrigirSessaoEstudo", sessao, { minutes: 40 });
    await um.mudar("desfazerSessaoEstudo", sessao, { status: "desfeita" });

    const solta = ambiente.novoId();
    const registro = await um.passo(
      "registrarSessaoEstudo",
      solta,
      null,
      novos({ state: um.estado(a, "concluida") }),
    );
    await um.enviar(registro);

    await um.passo(
      "arquivarHabito",
      habito,
      await um.versaoDoHabito(),
      visto("archived", false, true),
    );
    await um.passo(
      "registrarSessaoEstudo",
      ambiente.novoId(),
      null,
      novos({ state: um.estado(a, "concluida") }),
    );

    const { version } = await um.doServico("cursos", a.id);
    await um.passo("excluirCurso", a.id, version, excluir);
    await um.passo(
      "registrarSessaoEstudo",
      ambiente.novoId(),
      null,
      novos({ state: um.estado(a, "concluida") }),
    );
    await um.mudar("desfazerSessaoEstudo", solta, { status: "desfeita" });
    expect(um.aplicados()).toBeGreaterThanOrEqual(13);
    expect(um.recusas().length).toBeGreaterThanOrEqual(2);
  });

  it("planejam, fixam, replanejam e excluem igual", async () => {
    const um = await doisLados();
    const a = um.curso();
    await um.aceiteDe(a);
    const b = um.curso();
    await um.aceiteDe(b);

    const doOutro = await um.mesmaPrevia(um.janela(b));
    const primeira = await um.mesmaPrevia(um.janela(a));
    const plano = ambiente.novoId();
    um.planos.add(plano);
    const aceite = await um.passo("aceitarPlano", plano, null, novos({ state: primeira.state }));
    await um.enviar(aceite);
    await um.passo("aceitarPlano", ambiente.novoId(), null, novos({ state: primeira.state }));
    // A prévia do outro curso saiu antes do aceite, no mesmo horário.
    await um.passo("aceitarPlano", ambiente.novoId(), null, novos({ state: doOutro.state }));

    const ultima = primeira.sessions.at(-1)?.id as string;
    await um.passo("fixarSessao", plano, 1, {
      session_id: { seen: null, next: ultima },
      fixed: { seen: false, next: true },
    });
    const menos = await um.mesmaPrevia({ ...um.janela(a), minutes_per_day: 30 }, plano);
    const anterior = await um.doServico("planos", plano);
    await um.passo("replanejarPlano", plano, 2, visto("state", anterior.state, menos.state));
    await um.passo("excluirPlano", plano, 3, excluir);

    const outro = await um.mesmaPrevia(um.janela(b));
    const segundo = ambiente.novoId();
    um.planos.add(segundo);
    await um.passo("aceitarPlano", segundo, null, novos({ state: outro.state }));
    await um.passo("excluirCurso", b.id, 1, excluir);
    await um.passo("restaurarCurso", b.id, 2, restaurar);
    expect(um.aplicados()).toBeGreaterThanOrEqual(9);
    expect(um.recusas().length).toBeGreaterThanOrEqual(2);
  });

  it("ligam o curso ao projeto igual", async () => {
    const um = await doisLados();
    const projeto = ambiente.novoId();
    um.projetos.add(projeto);
    await um.passo("criarProjeto", projeto, null, novos({ name: "Varanda" }));
    const a = um.curso(projeto);
    await um.aceiteDe(a);
    await um.aceiteDe(um.curso(projeto));
    await um.aceiteDe(um.curso(ambiente.novoId()));
    const solto = a.state.replace(`"project_id":"${projeto}"`, '"project_id":null');
    await um.passo("editarCurso", a.id, 1, visto("state", a.state, solto));
    await um.passo("excluirCurso", a.id, 1, excluir);
    await um.passo("restaurarCurso", a.id, 2, restaurar);
    expect(um.aplicados()).toBeGreaterThanOrEqual(4);
    expect(um.recusas().length).toBeGreaterThanOrEqual(3);
  });
});
