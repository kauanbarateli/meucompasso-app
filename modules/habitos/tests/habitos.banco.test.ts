/** Hábito, marca, meta com vigência e pausa, pela API. */
import type { Ambiente, Pessoa } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { campoDoDia, respostaRotina } from "../contrato.ts";
import { montarRotina } from "../dominio.ts";
import { abrirHabitos, criacao, criar, desmarcar, marca, marcar } from "./apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirHabitos();
});
beforeEach(async () => {
  a = await ambiente.pessoa();
});
// Cada teste parte do mesmo dia, mesmo que o anterior tenha parado no meio do caminho.
let avancado = 0;
afterEach(() => dias(-avancado));
afterAll(() => ambiente?.fechar());

// O relógio das suítes parte de segunda, 16/03/2026, 11h em São Paulo.
const HOJE = "2026-03-16";
const AMANHA = "2026-03-17";
const PROXIMA_SEGUNDA = "2026-03-23";

/** Como a tela: lê as linhas, confere o formato e monta pela regra do domínio. */
const rotina = async (pessoa: Pessoa) =>
  montarRotina(respostaRotina.parse((await pessoa.consulta("rotinaDeHabitos")).corpo.data));
const primeiro = async (pessoa: Pessoa) => (await rotina(pessoa)).habitos[0];
const marcas = (habito: string) =>
  ambiente.comoAdmin<{ marked_on: string; origin: string }>(
    "SELECT marked_on::text, origin FROM habit_marks WHERE habit_id = $1 ORDER BY 1",
    [habito],
  );
const mudar = (pessoa: Pessoa, comando: string, id: string, changes: Record<string, unknown>) =>
  pessoa.comando(comando, { entity_id: id, observed_version: 1, changes });
const pausar = (pessoa: Pessoa, id: string) =>
  mudar(pessoa, "pausarHabito", id, { paused: { seen: false, next: true } });
const retomar = (pessoa: Pessoa, id: string) =>
  mudar(pessoa, "retomarHabito", id, { paused: { seen: true, next: false } });
const dias = (avanco: number) => {
  avancado += avanco;
  ambiente.relogio.avancar(avanco * 86_400_000);
};

describe("criar e editar", () => {
  it("aparece na rotina com a meta, sem marca", async () => {
    const id = await criar(ambiente, a, { name: "Caminhar" });

    expect(await rotina(a)).toMatchObject({
      hoje: HOJE,
      segunda: HOJE,
      fuso: "America/Sao_Paulo",
      habitos: [
        {
          id,
          version: 1,
          nome: "Caminhar",
          icone: "target",
          pausado: false,
          meta: 3,
          feitas: 0,
          sequencia: { primeiraSemana: true, semanas: 0 },
        },
      ],
      marcadosHoje: 0,
      habitosHoje: 1,
    });
  });

  it.each([
    ["sem nome", { name: "   " }],
    ["com nome grande demais", { name: "x".repeat(201) }],
    ["com meta zero", { weekly_target: 0 }],
    ["com meta de oito", { weekly_target: 8 }],
    ["com meta que não bate com os dias", { weekly_target: 2, week_days: 21 }],
    ["com um dia que a semana não tem", { week_days: 128 }],
    ["com ícone desconhecido", { icon: "foguete" }],
  ])("recusa o hábito %s", async (_nome, campos) => {
    const resposta = await a.comando("criarHabito", { changes: criacao(campos) });

    expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "invalido" });
    expect((await rotina(a)).habitos).toEqual([]);
  });

  it("troca nome, ícone e meta", async () => {
    const id = await criar(ambiente, a, { name: "Ler" });

    const resposta = await mudar(a, "editarHabito", id, {
      name: { seen: "Ler", next: "Ler 20 minutos" },
      icon: { seen: "target", next: "book" },
      weekly_target: { seen: 3, next: 5 },
    });

    expect(resposta.corpo.receipt).toMatchObject({ result: "applied", version: 2 });
    expect(await primeiro(a))?.toMatchObject({ nome: "Ler 20 minutos", icone: "book", meta: 5 });
    expect((await a.consulta("detalheDoHabito", { id })).corpo.data).toEqual({
      id,
      version: 2,
      name: "Ler 20 minutos",
      icon: "book",
      weekly_target: 5,
      week_days: 0,
      paused: false,
      archived: false,
    });
  });
});

describe("marcar o dia", () => {
  it("marcar duas vezes o mesmo dia resulta em uma marca, com origem manual", async () => {
    const id = await criar(ambiente, a);

    // Duas abas: as duas viam o dia sem marca.
    const primeira = await marcar(a, id, HOJE);
    const segunda = await marcar(a, id, HOJE);

    expect([primeira, segunda].map(({ corpo }) => corpo.receipt.result)).toEqual([
      "applied",
      "applied",
    ]);
    expect(await marcas(id)).toEqual([{ marked_on: HOJE, origin: "manual" }]);
    expect((await primeiro(a))?.feitas).toBe(1);
  });

  it("a resposta perdida, repetida, devolve o mesmo recibo e uma marca", async () => {
    const id = await criar(ambiente, a);
    const envelope = a.envelope("marcarDia", { ...marca(HOJE, true), entity_id: id });

    const primeira = await a.enviar(envelope);
    const repetida = await a.enviar(envelope);

    expect(repetida.corpo.receipt).toEqual(primeira.corpo.receipt);
    expect(await marcas(id)).toHaveLength(1);
  });

  it("o banco recusa a segunda marca do dia, venha de onde vier", async () => {
    const id = await criar(ambiente, a);
    await marcar(a, id, HOJE);

    await expect(
      ambiente.comoAdmin(
        `INSERT INTO habit_marks (owner_id, habit_id, marked_on, created_at)
         VALUES ($1, $2, $3, now())`,
        [a.titular, id, HOJE],
      ),
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("desfazer remove só a marca daquele dia, e desfazer de novo não muda nada", async () => {
    const id = await criar(ambiente, a);
    dias(1);
    await marcar(a, id, HOJE);
    await marcar(a, id, AMANHA);

    const primeira = await desmarcar(a, id, AMANHA);
    const segunda = await desmarcar(a, id, AMANHA);

    expect([primeira, segunda].map(({ corpo }) => corpo.receipt.result)).toEqual([
      "applied",
      "applied",
    ]);
    expect(await marcas(id)).toEqual([{ marked_on: HOJE, origin: "manual" }]);
  });

  it("com três por semana e duas marcas, marcar hoje cumpre a meta", async () => {
    dias(2);
    const id = await criar(ambiente, a);
    await marcar(a, id, HOJE);
    await marcar(a, id, AMANHA);
    expect(await primeiro(a))?.toMatchObject({ feitas: 2, resultado: "em_andamento" });

    await marcar(a, id, "2026-03-18");

    expect(await primeiro(a))?.toMatchObject({ feitas: 3, resultado: "cumprida" });
  });

  it.each([
    ["o futuro", AMANHA],
    ["antes da semana em que o hábito nasceu", "2026-03-15"],
    ["um dia que não existe", "2026-02-30"],
  ])("não marca %s", async (_nome, dia) => {
    const id = await criar(ambiente, a);

    const resposta = await marcar(a, id, dia);

    expect(resposta.corpo.receipt.result).not.toBe("applied");
    expect(await marcas(id)).toEqual([]);
  });

  it("um comando leva um dia só, e marcar não edita o hábito", async () => {
    const id = await criar(ambiente, a);

    const dois = await mudar(a, "marcarDia", id, {
      [campoDoDia(HOJE)]: { seen: false, next: true },
      [campoDoDia("2026-03-15")]: { seen: false, next: true },
    });
    const pelaEdicao = await mudar(a, "editarHabito", id, {
      [campoDoDia(HOJE)]: { seen: false, next: true },
    });

    expect([dois, pelaEdicao].map(({ corpo }) => corpo.receipt.code)).toEqual([
      "invalido",
      "invalido",
    ]);
    expect(await marcas(id)).toEqual([]);
  });

  it("quem não diz o que via não grava um dia fora do alcance", async () => {
    const id = await criar(ambiente, a);

    const resposta = await mudar(a, "marcarDia", id, {
      [campoDoDia(AMANHA)]: { seen: null, next: true },
    });

    expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "dia_sem_marca" });
    expect(await marcas(id)).toEqual([]);
  });
});

describe("meta com vigência", () => {
  it("mudar na quarta mantém a meta antiga na semana passada e vale na corrente", async () => {
    const id = await criar(ambiente, a, { weekly_target: 1 });
    await marcar(a, id, HOJE);
    // Quarta da semana seguinte, 25/03.
    dias(9);

    await mudar(a, "editarHabito", id, { weekly_target: { seen: 1, next: 5 } });

    const depois = await primeiro(a);
    // A passada continua cumprida com uma marca: se virasse cinco, a sequência zeraria.
    expect(depois).toMatchObject({ meta: 5, sequencia: { primeiraSemana: false, semanas: 1 } });
    expect(
      await ambiente.comoAdmin(
        `SELECT effective_from::text, weekly_target FROM habit_goals
         WHERE habit_id = $1 ORDER BY 1`,
        [id],
      ),
    ).toEqual([
      { effective_from: "2026-03-16", weekly_target: 1 },
      { effective_from: "2026-03-23", weekly_target: 5 },
    ]);
  });
});

describe("dias escolhidos", () => {
  // Um bit por dia, a partir de segunda.
  const SEGUNDA_QUARTA_SEXTA = 1 + 4 + 16;
  const TERCA_QUINTA = 2 + 8;
  const metas = (habito: string) =>
    ambiente.comoAdmin<{ desde: string; vezes: number; dias: number }>(
      `SELECT effective_from::text AS desde, weekly_target AS vezes, week_days AS dias
       FROM habit_goals WHERE habit_id = $1 ORDER BY 1`,
      [habito],
    );
  const detalhe = async (pessoa: Pessoa, id: string) =>
    (await pessoa.consulta("detalheDoHabito", { id })).corpo.data;

  it("cria com os dias, e a meta é a quantidade deles", async () => {
    const id = await criar(ambiente, a, { week_days: SEGUNDA_QUARTA_SEXTA });

    expect(await primeiro(a))?.toMatchObject({ meta: 3, escolhidos: SEGUNDA_QUARTA_SEXTA });
    expect(await detalhe(a, id)).toMatchObject({
      weekly_target: 3,
      week_days: SEGUNDA_QUARTA_SEXTA,
    });
    expect(await metas(id)).toEqual([{ desde: HOJE, vezes: 3, dias: SEGUNDA_QUARTA_SEXTA }]);
  });

  it("trocar os dias vale da semana corrente em diante, e a passada continua como foi", async () => {
    const id = await criar(ambiente, a, { weekly_target: 1, week_days: 1 });
    await marcar(a, id, HOJE);
    // Quarta da semana seguinte, 25/03.
    dias(9);

    await mudar(a, "editarHabito", id, {
      weekly_target: { seen: 1, next: 2 },
      week_days: { seen: 1, next: TERCA_QUINTA },
    });

    expect(await primeiro(a))?.toMatchObject({
      meta: 2,
      escolhidos: TERCA_QUINTA,
      sequencia: { primeiraSemana: false, semanas: 1 },
    });
    expect(await metas(id)).toEqual([
      { desde: HOJE, vezes: 1, dias: 1 },
      { desde: PROXIMA_SEGUNDA, vezes: 2, dias: TERCA_QUINTA },
    ]);
  });

  it("outros dias na mesma quantidade mudam só os dias", async () => {
    const id = await criar(ambiente, a, { weekly_target: 2, week_days: TERCA_QUINTA });

    await mudar(a, "editarHabito", id, { week_days: { seen: TERCA_QUINTA, next: 1 + 16 } });

    expect(await metas(id)).toEqual([{ desde: HOJE, vezes: 2, dias: 1 + 16 }]);
  });

  it("quem manda só a quantidade, como a versão anterior, volta a vezes por semana", async () => {
    const id = await criar(ambiente, a, { week_days: SEGUNDA_QUARTA_SEXTA });

    const resposta = await mudar(a, "editarHabito", id, { weekly_target: { seen: 3, next: 4 } });

    expect(resposta.corpo.receipt.result).toBe("applied");
    expect(await primeiro(a))?.toMatchObject({ meta: 4, escolhidos: 0 });
    expect(await metas(id)).toEqual([{ desde: HOJE, vezes: 4, dias: 0 }]);
  });

  it("tirar os dias mantém a quantidade", async () => {
    const id = await criar(ambiente, a, { week_days: SEGUNDA_QUARTA_SEXTA });

    await mudar(a, "editarHabito", id, { week_days: { seen: SEGUNDA_QUARTA_SEXTA, next: 0 } });

    expect(await metas(id)).toEqual([{ desde: HOJE, vezes: 3, dias: 0 }]);
  });

  it("trocar só o nome não mexe nos dias", async () => {
    const id = await criar(ambiente, a, { name: "Ler", week_days: SEGUNDA_QUARTA_SEXTA });

    await mudar(a, "editarHabito", id, { name: { seen: "Ler", next: "Reler" } });

    expect(await metas(id)).toEqual([{ desde: HOJE, vezes: 3, dias: SEGUNDA_QUARTA_SEXTA }]);
  });

  it("marcar num dia fora do combinado vale como marca", async () => {
    // Hoje é segunda; o combinado é terça e quinta.
    const id = await criar(ambiente, a, { weekly_target: 2, week_days: TERCA_QUINTA });

    expect((await marcar(a, id, HOJE)).corpo.receipt.result).toBe("applied");

    expect(await marcas(id)).toEqual([{ marked_on: HOJE, origin: "manual" }]);
    expect(await primeiro(a))?.toMatchObject({ feitas: 0, extras: 1 });
  });

  it("os dias saem na exportação pelo nome", async () => {
    const id = await criar(ambiente, a, { week_days: SEGUNDA_QUARTA_SEXTA });
    const { habitosNoServidor } = await import("../servidor.ts");

    const exportado = await ambiente.banco.comoPessoa(a.titular, (banco) =>
      habitosNoServidor.dadosDaConta.exportar({
        banco,
        titular: a.titular,
        fuso: "America/Sao_Paulo",
        agora: ambiente.relogio.agora(),
      } as never),
    );

    expect(exportado).toMatchObject({ metas: [{ habit_id: id, week_days: "seg, qua, sex" }] });
  });
});

describe("antes da estreia", () => {
  it("a meta editada vale a partir da semana da estreia, e sobrevive à virada", async () => {
    const a = await ambiente.pessoa();
    const id = await criar(ambiente, a);
    // A conta passa para um fuso em que ainda é a véspera da criação.
    await ambiente.comoAdmin("UPDATE habits SET started_on = $2 WHERE id = $1", [
      id,
      PROXIMA_SEGUNDA,
    ]);
    await ambiente.comoAdmin("UPDATE habit_goals SET effective_from = $2 WHERE habit_id = $1", [
      id,
      PROXIMA_SEGUNDA,
    ]);

    const editado = await a.comando("editarHabito", {
      entity_id: id,
      observed_version: 1,
      changes: { weekly_target: { seen: 3, next: 5 } },
    });

    expect(editado.corpo.receipt.result).toBe("applied");
    expect(
      await ambiente.comoAdmin(
        "SELECT effective_from::text AS desde, weekly_target AS vezes FROM habit_goals WHERE habit_id = $1",
        [id],
      ),
    ).toEqual([{ desde: PROXIMA_SEGUNDA, vezes: 5 }]);
  });
});

describe("dia que não recebe marca", () => {
  it("o pausado é recusado com o motivo, mesmo quando o comando o viu pausado", async () => {
    const a = await ambiente.pessoa();
    const id = await criar(ambiente, a);
    await pausar(a, id);

    const resposta = await a.comando("marcarDia", {
      entity_id: id,
      observed_version: 2,
      changes: { [campoDoDia(HOJE)]: { seen: "paused", next: true } },
    });

    expect(resposta.corpo.receipt).toMatchObject({
      result: "rejected",
      code: "dia_sem_marca",
      message: "Este dia está pausado e não recebe marca.",
    });
    expect(await marcas(id)).toEqual([]);
  });

  it("hoje, enquanto o hábito não começa, mesmo na semana da estreia", async () => {
    const a = await ambiente.pessoa();
    const id = await criar(ambiente, a);
    // A conta passa para um fuso em que ainda é a véspera da criação.
    await ambiente.comoAdmin("UPDATE habits SET started_on = $2 WHERE id = $1", [id, AMANHA]);

    const resposta = await a.comando("marcarDia", {
      entity_id: id,
      observed_version: 1,
      changes: { [campoDoDia(HOJE)]: { seen: false, next: true } },
    });

    expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "dia_sem_marca" });
    expect(await marcas(id)).toEqual([]);
  });

  it("a marca feita antes da pausa fica, e dá para tirar", async () => {
    const a = await ambiente.pessoa();
    const id = await criar(ambiente, a);
    await marcar(a, id, HOJE);
    await pausar(a, id);
    expect(await marcas(id)).toHaveLength(1);

    const tirada = await a.comando("desmarcarDia", {
      entity_id: id,
      observed_version: 3,
      changes: { [campoDoDia(HOJE)]: { seen: true, next: false } },
    });

    expect(tirada.corpo.receipt.result).toBe("applied");
    expect(await marcas(id)).toEqual([]);
  });
});

describe("troca de fuso e remoção", () => {
  it("a marca que ficou no futuro pela troca de fuso ainda se tira", async () => {
    const a = await ambiente.pessoa();
    const id = await criar(ambiente, a);
    // Feita quando, no fuso de antes, já era amanhã.
    await ambiente.comoAdmin(
      "INSERT INTO habit_marks (owner_id, habit_id, marked_on, created_at) VALUES ($1, $2, $3, now())",
      [a.titular, id, AMANHA],
    );

    const resposta = await a.comando("desmarcarDia", {
      entity_id: id,
      observed_version: 1,
      changes: { [campoDoDia(AMANHA)]: { seen: true, next: false } },
    });

    expect(resposta.corpo.receipt.result).toBe("applied");
    expect(await marcas(id)).toEqual([]);
  });

  it("remover um hábito com meta, marca e pausa deixa inteiro o de mesmo id na outra conta", async () => {
    const a = await ambiente.pessoa();
    const b = await ambiente.pessoa();
    const id = await criar(ambiente, a);
    await b.comando("criarHabito", { entity_id: id, changes: criacao() });
    for (const pessoa of [a, b]) {
      await marcar(pessoa, id, HOJE);
      await pausar(pessoa, id);
    }
    const linhas = (pessoa: Pessoa) =>
      Promise.all(
        ["habits", "habit_goals", "habit_marks", "habit_pauses"].map(async (tabela) => {
          const achadas = await ambiente.comoAdmin(`SELECT 1 FROM ${tabela} WHERE owner_id = $1`, [
            pessoa.titular,
          ]);
          return achadas.length;
        }),
      );
    expect(await linhas(a)).toEqual([1, 1, 1, 1]);
    const { habito } = await import("../lib/entidade.ts");

    await ambiente.banco.comoPessoa(a.titular, (banco) =>
      habito.remover({ banco, titular: a.titular } as never, id as never),
    );

    expect(await linhas(a)).toEqual([0, 0, 0, 0]);
    expect(await linhas(b)).toEqual([1, 1, 1, 1]);
  });
});

describe("pausar e arquivar", () => {
  it("pausado não se marca; retomado, volta", async () => {
    const id = await criar(ambiente, a);

    await pausar(a, id);
    expect(await primeiro(a))?.toMatchObject({ pausado: true, resultado: "pausada" });
    expect((await marcar(a, id, HOJE)).corpo.receipt.result).toBe("conflict");

    await retomar(a, id);
    expect(await primeiro(a))?.toMatchObject({ pausado: false, resultado: "em_andamento" });
    expect((await marcar(a, id, HOJE)).corpo.receipt.result).toBe("applied");
  });

  it("a semana pausada não quebra a sequência", async () => {
    const id = await criar(ambiente, a, { weekly_target: 1 });
    await marcar(a, id, HOJE);
    dias(7);
    await pausar(a, id);
    dias(7);
    await retomar(a, id);

    expect((await primeiro(a))?.sequencia.semanas).toBe(1);
  });

  it("pausar de novo no dia em que retomou mantém o hábito parado", async () => {
    const id = await criar(ambiente, a);
    dias(1);
    await pausar(a, id);
    dias(1);
    await retomar(a, id);
    await pausar(a, id);

    expect(await primeiro(a))?.toMatchObject({ pausado: true });
  });

  it("arquivado sai da rotina e volta ao desarquivar, com as marcas", async () => {
    const id = await criar(ambiente, a, { name: "Meditar" });
    await marcar(a, id, HOJE);

    await mudar(a, "arquivarHabito", id, { archived: { seen: false, next: true } });
    expect(await rotina(a)).toMatchObject({
      habitos: [],
      arquivados: [{ id, nome: "Meditar" }],
      mes: { registros: 1 },
    });

    await mudar(a, "desarquivarHabito", id, { archived: { seen: true, next: false } });
    expect(await primeiro(a))?.toMatchObject({ id, feitas: 1 });
  });
});

describe("dados da conta", () => {
  it("exporta e apaga hábito, meta, marca e pausa, só do titular", async () => {
    const b = await ambiente.pessoa();
    const id = await criar(ambiente, a, { name: "De A" });
    await marcar(a, id, HOJE);
    await pausar(a, id);
    const deB = await criar(ambiente, b, { name: "De B" });
    const { habitosNoServidor } = await import("../servidor.ts");
    const como = <T>(pessoa: Pessoa, trabalho: (contexto: never) => Promise<T>) =>
      ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
        trabalho({
          banco,
          titular: pessoa.titular,
          fuso: "America/Sao_Paulo",
          agora: ambiente.relogio.agora(),
        } as never),
      );

    const exportado = await como(a, (contexto) =>
      habitosNoServidor.dadosDaConta.exportar(contexto),
    );

    expect(exportado).toMatchObject({
      habitos: [{ id, name: "De A" }],
      metas: [{ habit_id: id, effective_from: HOJE, weekly_target: 3 }],
      marcas: [{ habit_id: id, marked_on: HOJE, origin: "manual" }],
      paradas: [{ habit_id: id, reason: "pause", starts_on: HOJE, resumes_on: null }],
    });
    expect(JSON.stringify(exportado)).not.toContain(deB);

    await como(a, (contexto) => habitosNoServidor.dadosDaConta.excluirDoTitular(contexto));

    for (const tabela of ["habits", "habit_goals", "habit_marks", "habit_pauses"]) {
      expect(
        await ambiente.comoAdmin(`SELECT 1 FROM ${tabela} WHERE owner_id = $1`, [a.titular]),
      ).toEqual([]);
    }
    expect((await rotina(b)).habitos).toHaveLength(1);
  });
});
