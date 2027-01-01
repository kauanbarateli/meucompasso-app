/** Contas que se repetem e valores a receber, pela API e pela fila (MC18-03). */
import { respostaDaPrevisao, respostaDoExtrato } from "@app/financas/contrato";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
let comeco: number;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
// Cada teste parte de 16/03/2026, 11h em São Paulo.
beforeEach(async () => {
  comeco = Date.parse(ambiente.relogio.agora());
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterEach(() => ambiente.relogio.avancar(comeco - Date.parse(ambiente.relogio.agora())));
afterAll(() => ambiente?.fechar());

// Como no serviço, o executor conhece quem acompanha a conta: sem os Avisos, nada se marcaria.
const fila = () =>
  criarExecutor({
    ...ambiente.fontes,
    modulos: MODULOS.filter(({ id }) => id === "financas" || id === "avisos"),
  }).executar();
const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));

async function aplicar(pessoa: Pessoa, comando: string, dados: Record<string, unknown>) {
  const resposta = await pessoa.comando(comando, dados);
  expect(resposta.corpo.receipt, comando).toMatchObject({ result: "applied" });
}

async function repetir(pessoa: Pessoa, campos: Record<string, unknown> = {}) {
  const id = ambiente.novoId();
  await aplicar(pessoa, "criarRepeticao", {
    entity_id: id,
    changes: novos({
      name: "Internet",
      amount_cents: 11_990,
      frequency: "mensal",
      starts_on: "2026-03-18",
      until_on: null,
      alert_time: null,
      ...campos,
    }),
  });
  await fila();
  return id;
}

interface Ocorrencia {
  id: string;
  version: number;
  vence: string;
  valor: number;
}
/** As que a pessoa vê, em ordem de vencimento. */
const ocorrencias = async (serie: string) =>
  (await ambiente.comoAdmin(
    `SELECT id, version, due_on::text AS vence, amount_cents AS valor FROM bills
      WHERE series_id = $1 AND deleted_at IS NULL ORDER BY due_on`,
    [serie],
  )) as unknown as Ocorrencia[];
const na = async (serie: string, mes: string) => {
  const achada = (await ocorrencias(serie)).find(({ vence }) => vence.startsWith(mes));
  if (!achada) throw new Error(`Sem ocorrência em ${mes}.`);
  return achada;
};

const pagar = (pessoa: Pessoa, { id, version, valor }: Ocorrencia, dia = "2026-03-16") =>
  aplicar(pessoa, "pagarConta", {
    entity_id: id,
    observed_version: version,
    changes: {
      paid_on: { seen: null, next: dia },
      amount_cents: { seen: valor, next: valor },
    },
  });

const previsao = async (pessoa: Pessoa, mes = "2026-03") =>
  respostaDaPrevisao.parse((await pessoa.consulta("previsaoDoMes", { mes })).corpo.data);
const extrato = async (pessoa: Pessoa) =>
  respostaDoExtrato.parse((await pessoa.consulta("extratoDoMes")).corpo.data);

async function mudar(pessoa: Pessoa, serie: string, campo: string, de: unknown, para: unknown) {
  const [linha] = await ambiente.comoAdmin("SELECT version FROM bill_series WHERE id = $1", [
    serie,
  ]);
  await aplicar(pessoa, "mudarRepeticao", {
    entity_id: serie,
    observed_version: Number((linha as { version: number }).version),
    changes: { [campo]: { seen: de, next: para } },
  });
  await fila();
}

describe("as ocorrências", () => {
  it("o dia 31 cai no último dia dos meses curtos e volta ao 31", async () => {
    const serie = await repetir(a, { starts_on: "2025-12-31" });
    expect((await ocorrencias(serie)).slice(0, 5).map(({ vence }) => vence)).toEqual([
      "2025-12-31",
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
      "2026-04-30",
    ]);
    // Até doze meses adiante de 16/03/2026.
    expect((await ocorrencias(serie)).at(-1)?.vence).toBe("2027-02-28");
  });

  it("gerar de novo não duplica, nem pedindo o mesmo comando", async () => {
    const serie = await repetir(a);
    const antes = await ocorrencias(serie);
    expect(antes).toHaveLength(12);
    await mudar(a, serie, "until_on", null, "2030-01-01");
    await fila();
    expect((await ocorrencias(serie)).map(({ id }) => id)).toEqual(antes.map(({ id }) => id));
    const repetido = await a.comando("gerarOcorrencia", {
      entity_id: antes[0]?.id,
      changes: novos({ series_id: serie, period: "2026-03" }),
    });
    expect(repetido.corpo.receipt.result).toBe("rejected");
    expect(await ocorrencias(serie)).toHaveLength(12);
  });

  it("no mês seguinte a fila estende o horizonte", async () => {
    const serie = await repetir(a);
    ambiente.relogio.avancar(Date.parse("2026-04-01T12:00:00Z") - comeco);
    await fila();
    expect((await ocorrencias(serie)).at(-1)?.vence).toBe("2027-03-18");
  });

  it("mudar um mês mantém os outros, e a regra não o desfaz", async () => {
    const serie = await repetir(a);
    const abril = await na(serie, "2026-04");
    await aplicar(a, "editarContaAPagar", {
      entity_id: abril.id,
      observed_version: abril.version,
      changes: { amount_cents: { seen: 11_990, next: 12_990 } },
    });
    await mudar(a, serie, "until_on", null, "2030-01-01");
    expect((await na(serie, "2026-04")).valor).toBe(12_990);
    expect((await na(serie, "2026-05")).valor).toBe(11_990);
  });

  it("esta e as próximas não muda as pagas nem as ajustadas, e dá para desfazer", async () => {
    const serie = await repetir(a);
    await pagar(a, await na(serie, "2026-05"));
    const junho = await na(serie, "2026-06");
    await aplicar(a, "editarContaAPagar", {
      entity_id: junho.id,
      observed_version: junho.version,
      changes: { amount_cents: { seen: 11_990, next: 9_000 } },
    });

    const nova = ambiente.novoId();
    await aplicar(a, "dividirRepeticao", {
      entity_id: nova,
      changes: novos({
        previous_id: serie,
        from_on: "2026-04-18",
        due_on: "2026-04-20",
        name: "Internet",
        amount_cents: 13_990,
        alert_time: null,
      }),
    });
    await fila();

    expect((await ocorrencias(serie)).map(({ vence }) => vence)).toEqual(["2026-03-18"]);
    const depois = await ocorrencias(nova);
    expect(depois.slice(0, 4).map(({ vence, valor }) => [vence, valor])).toEqual([
      ["2026-04-20", 13_990],
      ["2026-05-18", 11_990],
      ["2026-06-18", 9_000],
      ["2026-07-20", 13_990],
    ]);
    expect(new Set(depois.map(({ vence }) => vence.slice(0, 7))).size).toBe(depois.length);

    await mudar(a, serie, "successor_id", nova, null);
    expect((await na(serie, "2026-04")).valor).toBe(11_990);
    expect((await na(serie, "2026-04")).vence).toBe("2026-04-18");
    expect((await na(serie, "2026-06")).valor).toBe(9_000);
    expect(await ocorrencias(nova)).toEqual([]);
  });

  it("pausar tira as futuras, e retomar traz de volta", async () => {
    const serie = await repetir(a);
    await mudar(a, serie, "paused", false, true);
    expect(await ocorrencias(serie)).toEqual([]);
    await mudar(a, serie, "paused", true, false);
    expect(await ocorrencias(serie)).toHaveLength(12);
  });

  it("encerrar preserva as pagas", async () => {
    const serie = await repetir(a);
    await pagar(a, await na(serie, "2026-05"));
    await mudar(a, serie, "until_on", null, "2026-03-31");
    expect((await ocorrencias(serie)).map(({ vence }) => vence)).toEqual([
      "2026-03-18",
      "2026-05-18",
    ]);
    expect((await extrato(a)).lancamentos).toHaveLength(1);
  });

  it("uma regra que acaba antes de começar não entra", async () => {
    const resposta = await a.comando("criarRepeticao", {
      entity_id: ambiente.novoId(),
      changes: novos({
        name: "Internet",
        amount_cents: 11_990,
        frequency: "mensal",
        starts_on: "2026-03-18",
        until_on: "2026-03-01",
        alert_time: null,
      }),
    });
    expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "invalido" });
  });

  it("cada ocorrência a pagar pede o seu aviso, e a receber não", async () => {
    const pagarSerie = await repetir(a, { alert_time: "09:00" });
    const receberSerie = await repetir(a, { direction: "receber", alert_time: "09:00" });
    const avisos = await ambiente.comoAdmin(
      "SELECT DISTINCT entity_id FROM jobs WHERE owner_id = $1 AND kind = 'avisos'",
      [a.titular],
    );
    const pedidos = avisos.map((linha) => (linha as { entity_id: string }).entity_id);
    expect(pedidos).toContain((await na(pagarSerie, "2026-04")).id);
    const marcados = await ambiente.comoAdmin("SELECT item_id FROM notices WHERE owner_id = $1", [
      a.titular,
    ]);
    const itens = marcados.map((linha) => (linha as { item_id: string }).item_id);
    expect(itens).toContain((await na(pagarSerie, "2026-04")).id);
    expect(itens).not.toContain((await na(receberSerie, "2026-04")).id);
  });
});

describe("valor a receber", () => {
  async function aReceber(pessoa: Pessoa, dia = "2026-03-14") {
    const id = ambiente.novoId();
    await aplicar(pessoa, "criarContaAPagar", {
      entity_id: id,
      changes: novos({
        name: "Trabalho",
        amount_cents: 300_000,
        due_on: dia,
        alert_time: null,
        direction: "receber",
      }),
    });
    return id;
  }

  it("atrasado, continua na previsão e fora da receita", async () => {
    await aReceber(a, "2026-02-10");
    expect(await previsao(a)).toMatchObject({ aReceber: 300_000, aPagar: 0 });
    expect((await previsao(a)).receber).toHaveLength(1);
    expect(await extrato(a)).toMatchObject({ resultado: 0, lancamentos: [] });
    expect((await a.consulta("contasDoMes", { mes: "2026-03" })).corpo.data).toMatchObject({
      aPagar: 0,
      contas: [],
      vencidas: [],
    });
  });

  it("recebido, vira entrada no mês e sai da previsão", async () => {
    const id = await aReceber(a);
    await pagar(a, { id, version: 1, valor: 300_000, vence: "2026-03-14" }, "2026-03-14");
    expect(await extrato(a)).toMatchObject({
      resultado: 300_000,
      lancamentos: [{ tipo: "entrada", valor: 300_000, daBaixa: true }],
    });
    expect((await previsao(a)).aReceber).toBe(0);
    const [entrada] = (await extrato(a)).lancamentos;
    const excluir = await a.comando("excluirLancamento", {
      entity_id: entrada?.id,
      observed_version: 1,
      changes: {},
    });
    expect(excluir.corpo.receipt).toMatchObject({ code: "lancamento_do_recebimento" });
  });
});

it("com os valores ocultos, a previsão não traz número nem linhas", async () => {
  await repetir(a, { direction: "receber" });
  await aplicar(a, "mudarValoresOcultos", {
    entity_id: a.titular,
    observed_version: 1,
    changes: { hidden: { seen: false, next: true } },
  });
  expect(await previsao(a)).toMatchObject({ aReceber: null, aPagar: null, receber: [] });
});

it("B não vê a regra de A, nem a muda, nem gera dela", async () => {
  const serie = await repetir(a);
  const abril = await na(serie, "2026-04");
  // A consulta do que é de outra conta responde com erro, sem dados.
  expect((await b.consulta("detalheDaConta", { id: abril.id })).corpo.data ?? null).toBeNull();
  for (const [comando, entity_id, changes] of [
    ["mudarRepeticao", serie, { paused: { seen: false, next: true } }],
    [
      "dividirRepeticao",
      ambiente.novoId(),
      novos({
        previous_id: serie,
        from_on: "2026-04-18",
        due_on: "2026-04-18",
        name: "De B",
        amount_cents: 1,
        alert_time: null,
      }),
    ],
    ["gerarOcorrencia", ambiente.novoId(), novos({ series_id: serie, period: "2027-03" })],
  ] as const) {
    const resposta = await b.comando(comando, {
      entity_id,
      ...(comando === "mudarRepeticao" && { observed_version: 1 }),
      changes,
    });
    const idAusente = ambiente.novoId();
    const changesAusentes =
      comando === "dividirRepeticao"
        ? { ...changes, previous_id: { next: idAusente } }
        : comando === "gerarOcorrencia"
          ? { ...changes, series_id: { next: idAusente } }
          : changes;
    const ausente = await b.comando(comando, {
      entity_id: comando === "mudarRepeticao" ? idAusente : ambiente.novoId(),
      ...(comando === "mudarRepeticao" && { observed_version: 1 }),
      changes: changesAusentes,
    });
    expect(resposta.status, comando).toBe(ausente.status);
    expect(ausente.corpo.receipt.result, comando).toBe("rejected");
    expect(ausente.corpo.receipt.code, comando).toBeTruthy();
    expect(resposta.corpo.receipt, comando).toMatchObject({
      result: "rejected",
      code: ausente.corpo.receipt.code,
    });
  }
  expect((await previsao(b)).receber).toEqual([]);
  expect((await ocorrencias(serie)).map(({ valor }) => valor)).toEqual(Array(12).fill(11_990));
});
