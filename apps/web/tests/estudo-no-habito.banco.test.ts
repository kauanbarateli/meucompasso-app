/** O estudo que conta no hábito (MC15-04, ADR 0133), com os módulos como a montagem os liga. */
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterAll(() => ambiente?.fechar());

// O relógio das suítes parte de segunda, 16/03/2026, 11h em São Paulo.
const SEGUNDA = "2026-03-16";
const TERCA = "2026-03-17";
let avancado = 0;
const dias = (avanco: number) => {
  avancado += avanco;
  ambiente.relogio.avancar(avanco * 86_400_000);
};
afterEach(() => dias(-avancado));

const aplicar = async (pessoa: Pessoa, comando: string, pedido: Record<string, unknown>) => {
  const resposta = await pessoa.comando(comando, pedido);
  expect(resposta.corpo.receipt?.result, `${comando}: ${JSON.stringify(resposta.corpo)}`).toBe(
    "applied",
  );
};

interface Cenario {
  curso: string;
  materia: string;
  habito: string;
}

/** Um curso, um hábito criado na segunda e a ligação entre os dois; o teste começa na terça. */
async function preparar(pessoa: Pessoa, { ligar = true } = {}): Promise<Cenario> {
  const curso = ambiente.novoId();
  const materia = ambiente.novoId();
  const habito = ambiente.novoId();
  await aplicar(pessoa, "aceitarCurso", {
    entity_id: curso,
    changes: {
      state: {
        next: JSON.stringify({
          name: "Curso",
          project_id: null,
          notebook_id: null,
          subjects: [
            {
              id: materia,
              name: "Matéria",
              subject: "",
              status: "a_comecar",
              icon: "book",
              exam_name: null,
              exam_on: null,
              lessons: [],
            },
          ],
        }),
      },
      notebook_name: { next: null },
    },
  });
  await aplicar(pessoa, "criarHabito", {
    entity_id: habito,
    changes: {
      name: { next: "Estudar" },
      weekly_target: { next: 3 },
      icon: { next: "book" },
    },
  });
  if (ligar) await ligacao(pessoa, curso, null, habito);
  dias(1);
  return { curso, materia, habito };
}

const ligacao = (pessoa: Pessoa, curso: string, antes: string | null, depois: string | null) =>
  aplicar(pessoa, "ligarEstudoAoHabito", {
    entity_id: curso,
    observed_version: antes === null ? 1 : 2,
    changes: { habit_id: { seen: antes, next: depois } },
  });

const estado = ({ curso, materia }: Cenario, muda: Record<string, unknown> = {}) =>
  JSON.stringify({
    course_id: curso,
    subject_id: materia,
    lesson_id: null,
    plan_id: null,
    planned_id: null,
    day: TERCA,
    status: "concluida",
    accumulated_ms: 0,
    started_at: null,
    minutes: 30,
    note: "",
    ...muda,
  });

interface Sessao {
  id: string;
  state: string;
  versao: number;
}

async function registrar(pessoa: Pessoa, cenario: Cenario, muda: Record<string, unknown> = {}) {
  const sessao: Sessao = { id: ambiente.novoId(), state: estado(cenario, muda), versao: 1 };
  await aplicar(pessoa, "registrarSessaoEstudo", {
    entity_id: sessao.id,
    changes: { state: { next: sessao.state } },
  });
  return sessao;
}

async function mudarSessao(
  pessoa: Pessoa,
  comando: string,
  sessao: Sessao,
  muda: Record<string, unknown>,
) {
  const state = JSON.stringify({ ...JSON.parse(sessao.state), ...muda });
  await aplicar(pessoa, comando, {
    entity_id: sessao.id,
    observed_version: sessao.versao,
    changes: { state: { seen: sessao.state, next: state } },
  });
  return { ...sessao, state, versao: sessao.versao + 1 };
}
const desfazer = (pessoa: Pessoa, sessao: Sessao) =>
  mudarSessao(pessoa, "desfazerSessaoEstudo", sessao, { status: "desfeita" });

const marcarAMao = (pessoa: Pessoa, habito: string, dia: string) =>
  aplicar(pessoa, "marcarDia", {
    entity_id: habito,
    observed_version: 1,
    changes: { [`day_${dia.replaceAll("-", "_")}`]: { seen: false, next: true } },
  });

/** As origens de cada dia marcado, como a rotina as entrega. */
async function marcados(pessoa: Pessoa) {
  const habito = (await pessoa.consulta("rotinaDeHabitos")).corpo.data.habitos[0];
  return {
    mao: [...(habito?.marcas ?? [])].sort(),
    estudo: [...(habito?.estudo ?? [])].sort(),
  };
}

beforeEach(async () => {
  a = await ambiente.pessoa();
});

describe("desfazer", () => {
  it.each([
    ["a primeira de duas mantém o dia", false, 1, { mao: [], estudo: [TERCA] }],
    ["as duas retira o dia", false, 2, { mao: [], estudo: [] }],
    ["as duas com marca manual mantém", true, 2, { mao: [TERCA], estudo: [] }],
  ])("%s", async (_nome, manual, quantas, esperado) => {
    const cenario = await preparar(a);
    const sessoes = [await registrar(a, cenario), await registrar(a, cenario)];
    if (manual) await marcarAMao(a, cenario.habito, TERCA);
    // Duas sessões na terça: um dia só no hábito.
    expect((await marcados(a)).estudo).toEqual([TERCA]);

    for (const sessao of sessoes.slice(0, quantas)) await desfazer(a, sessao);

    expect(await marcados(a)).toEqual(esperado);
  });
});

it("reenviar a mesma operação não conta duas vezes", async () => {
  const cenario = await preparar(a);
  const envio = a.envelope("registrarSessaoEstudo", {
    entity_id: ambiente.novoId(),
    changes: { state: { next: estado(cenario) } },
  });
  for (let vez = 0; vez < 2; vez++)
    expect((await a.enviar(envio)).corpo.receipt.result).toBe("applied");
  const linhas = await ambiente.comoAdmin("SELECT 1 FROM habit_contributions WHERE owner_id = $1", [
    a.titular,
  ]);
  expect(linhas).toHaveLength(1);
});

it("a sessão registrada pela captura também conta", async () => {
  const cenario = await preparar(a);
  const captura = ambiente.novoId();
  await aplicar(a, "criarCaptura", {
    entity_id: captura,
    changes: { text: { next: "Revisei a matéria" } },
  });
  await aplicar(a, "converterCaptura", {
    entity_id: captura,
    observed_version: 1,
    changes: {
      destination_type: { seen: null, next: "sessao_de_estudo" },
      destination_id: { seen: null, next: ambiente.novoId() },
      destination_fields: {
        seen: null,
        next: JSON.stringify({
          course_id: cenario.curso,
          subject_id: cenario.materia,
          day: TERCA,
          minutes: 30,
        }),
      },
    },
  });

  expect((await marcados(a)).estudo).toEqual([TERCA]);
});

it("a sessão que atravessa a meia-noite conta no dia em que começou", async () => {
  const cenario = await preparar(a);
  const inicio = new Date(ambiente.relogio.agora()).toISOString();
  const sessao: Sessao = {
    id: ambiente.novoId(),
    state: estado(cenario, { status: "andando", minutes: null, started_at: inicio }),
    versao: 1,
  };
  await aplicar(a, "iniciarSessaoEstudo", {
    entity_id: sessao.id,
    changes: { state: { next: sessao.state } },
  });
  expect((await marcados(a)).estudo).toEqual([]);
  dias(1);

  await mudarSessao(a, "encerrarSessaoEstudo", sessao, {
    status: "concluida",
    minutes: 45,
    accumulated_ms: 2_700_000,
    started_at: null,
  });

  expect((await marcados(a)).estudo).toEqual([TERCA]);
});

it("corrigir o dia da sessão leva a marca junto", async () => {
  const cenario = await preparar(a);
  const sessao = await registrar(a, cenario);
  await mudarSessao(a, "corrigirSessaoEstudo", sessao, { day: SEGUNDA });
  expect((await marcados(a)).estudo).toEqual([SEGUNDA]);
});

it("sem ligar nada conta, e desligar preserva o que já contou", async () => {
  const cenario = await preparar(a, { ligar: false });
  await registrar(a, cenario, { day: SEGUNDA });
  expect((await marcados(a)).estudo).toEqual([]);

  await ligacao(a, cenario.curso, null, cenario.habito);
  const contada = await registrar(a, cenario);
  await ligacao(a, cenario.curso, cenario.habito, null);
  await registrar(a, cenario, { day: SEGUNDA });

  expect((await marcados(a)).estudo).toEqual([TERCA]);
  // Desfazer continua valendo para o que contou antes de desligar.
  await desfazer(a, contada);
  expect((await marcados(a)).estudo).toEqual([]);
});

it.each([
  // Só criar para: desfazer é o estudo limpando o que é dele.
  ["habitos", []],
  // Com Estudos desligado os comandos são recusados, e o que existe fica.
  ["estudos", [{ day: TERCA }]],
])("com %s desligado nada se cria, e o desfazer que passa retira", async (modulo, sobra) => {
  const cenario = await preparar(a);
  const antes = await registrar(a, cenario);
  await aplicar(a, "criarEscolhaDeModulo", {
    entity_id: ambiente.novoId(),
    changes: { module: { next: modulo }, hidden: { next: false }, disabled: { next: true } },
  });

  await a.comando("registrarSessaoEstudo", {
    entity_id: ambiente.novoId(),
    changes: { state: { next: estado(cenario, { day: SEGUNDA }) } },
  });
  await a.comando("desfazerSessaoEstudo", {
    entity_id: antes.id,
    observed_version: 1,
    changes: {
      state: {
        seen: antes.state,
        next: JSON.stringify({ ...JSON.parse(antes.state), status: "desfeita" }),
      },
    },
  });

  const linhas = await ambiente.comoAdmin<{ day: string }>(
    "SELECT day::text FROM habit_contributions WHERE owner_id = $1",
    [a.titular],
  );
  expect(linhas).toEqual(sobra);
});

it("uma conta não liga nem vê o hábito e o curso da outra", async () => {
  const b = await ambiente.pessoa();
  const deA = await preparar(a);
  const deB = await preparar(b, { ligar: false });

  for (const [curso, habito] of [
    [deA.curso, deB.habito],
    [deB.curso, deA.habito],
  ]) {
    const resposta = await b.comando("ligarEstudoAoHabito", {
      entity_id: curso,
      observed_version: 1,
      changes: { habit_id: { seen: null, next: habito } },
    });
    expect(resposta.corpo.receipt.result).toBe("rejected");
  }
  await registrar(a, deA);

  expect((await b.consulta("habitosParaEstudos")).corpo.data.items).toEqual([
    { id: deB.habito, nome: "Estudar" },
  ]);
  expect((await b.consulta("ligacoesDeHabito")).corpo.data.items).toEqual([]);
  expect((await marcados(b)).estudo).toEqual([]);
  expect((await a.consulta("ligacoesDeHabito")).corpo.data.items).toEqual([
    { id: deA.curso, version: 2, habit_id: deA.habito },
  ]);
});
