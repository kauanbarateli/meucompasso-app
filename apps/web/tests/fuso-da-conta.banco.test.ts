/**
 * O fuso da conta muda pelo caminho de comandos: o dia de hoje acompanha, o que já foi marcado
 * fica na data em que foi feito, e ninguém toca no fuso de outra pessoa.
 */
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
beforeEach(async () => {
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const ler = async (pessoa: Pessoa, consulta: string) =>
  (await pessoa.consulta(consulta)).corpo.data;

async function trocar(pessoa: Pessoa, visto: string, novo: string, id = pessoa.titular) {
  const { version } = await ler(pessoa, "fusoDaConta");
  const resposta = await pessoa.comando("trocarFuso", {
    entity_id: id,
    observed_version: version,
    changes: { timezone: { seen: visto, next: novo } },
  });
  return resposta.corpo.receipt;
}

async function recusar(pessoa: Pessoa, regiao: string) {
  const { version } = await ler(pessoa, "fusoDaConta");
  const resposta = await pessoa.comando("recusarFuso", {
    entity_id: pessoa.titular,
    observed_version: version,
    changes: { declined_timezone: { seen: null, next: regiao } },
  });
  return resposta.corpo.receipt;
}

it("diz o fuso guardado, o registro que o comando altera e o que já foi recusado", async () => {
  expect(await ler(a, "fusoDaConta")).toEqual({
    id: a.titular,
    version: 1,
    fuso: "America/Sao_Paulo",
    reconhecido: true,
    recusados: [],
  });
});

it("trocar muda o dia de hoje e deixa cada marca na data em que foi feita", async () => {
  const habito = ambiente.novoId();
  await a.comando("criarHabito", {
    entity_id: habito,
    changes: { name: { next: "Caminhar" }, icon: { next: "target" }, weekly_target: { next: 3 } },
  });
  await a.comando("marcarDia", {
    entity_id: habito,
    observed_version: 1,
    changes: { day_2026_03_16: { seen: false, next: true } },
  });
  const antes = await ler(a, "rotinaDeHabitos");
  expect(antes.hoje).toBe("2026-03-16");

  // No meio do dia 16 em São Paulo já é dia 17 no outro lado do mundo.
  expect((await trocar(a, "America/Sao_Paulo", "Pacific/Kiritimati")).result).toBe("applied");

  const depois = await ler(a, "rotinaDeHabitos");
  expect(depois.hoje).toBe("2026-03-17");
  expect(depois.habitos[0].marcas).toEqual(["2026-03-16"]);
  expect((await ler(a, "minhaConta")).fuso).toBe("Pacific/Kiritimati");

  // A volta também não duplica nem some com nada.
  expect((await trocar(a, "Pacific/Kiritimati", "America/Sao_Paulo")).result).toBe("applied");
  const deVolta = await ler(a, "rotinaDeHabitos");
  expect([deVolta.hoje, deVolta.habitos[0].marcas]).toEqual(["2026-03-16", ["2026-03-16"]]);
});

it("uma tela com o fuso antigo não marca um dia que ainda não chegou para a conta", async () => {
  const habito = ambiente.novoId();
  await a.comando("criarHabito", {
    entity_id: habito,
    changes: { name: { next: "Ler" }, icon: { next: "book" }, weekly_target: { next: 3 } },
  });
  // Às 14h UTC, o dia 17 só existe em fusos adiantados, e a conta está em São Paulo.
  const resposta = await a.comando("marcarDia", {
    entity_id: habito,
    observed_version: 1,
    changes: { day_2026_03_17: { seen: false, next: true } },
  });

  // O dia futuro não tem campo no registro: o que a tela velha diz ter visto não confere, e
  // o serviço responde conflito antes de olhar a regra. O que vale é não marcar.
  expect(resposta.corpo.receipt.result).toBe("conflict");
  expect((await ler(a, "rotinaDeHabitos")).habitos[0].marcas).toEqual([]);
});

it("quem escolheu sobre um fuso que já mudou em outro aparelho recebe o conflito", async () => {
  expect((await trocar(a, "America/Sao_Paulo", "Europe/Lisbon")).result).toBe("applied");

  const recibo = await trocar(a, "America/Sao_Paulo", "America/Manaus");

  expect(recibo).toMatchObject({
    result: "conflict",
    conflicts: [{ field: "timezone", current: "Europe/Lisbon" }],
  });
  expect((await ler(a, "fusoDaConta")).fuso).toBe("Europe/Lisbon");
});

it("só entra região que o sistema conhece", async () => {
  for (const regiao of ["+03:00", "Lugar/Nenhum", ""]) {
    expect((await trocar(a, "America/Sao_Paulo", regiao)).result, regiao).toBe("rejected");
  }
  expect((await ler(a, "fusoDaConta")).fuso).toBe("America/Sao_Paulo");
});

it("ninguém troca nem recusa fuso pela conta de outra pessoa", async () => {
  const recibo = await trocar(b, "America/Sao_Paulo", "Europe/Lisbon", a.titular);

  expect(recibo).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  expect(await ler(a, "fusoDaConta")).toMatchObject({ version: 1, fuso: "America/Sao_Paulo" });
  expect(await ler(b, "fusoDaConta")).toMatchObject({ version: 1, fuso: "America/Sao_Paulo" });
});

it("a recusa fica na conta, uma vez, e não muda o fuso", async () => {
  expect((await recusar(a, "Europe/Lisbon")).result).toBe("applied");
  expect((await recusar(a, "Europe/Lisbon")).result).toBe("applied");

  expect(await ler(a, "fusoDaConta")).toMatchObject({
    fuso: "America/Sao_Paulo",
    recusados: ["Europe/Lisbon"],
  });
  expect((await ler(b, "fusoDaConta")).recusados).toEqual([]);
});

it("fuso que o sistema deixou de reconhecer não derruba a conta, e dá para trocar", async () => {
  // O banco conhece "Factory"; o sistema que calcula o dia, não.
  await ambiente.comoAdmin("UPDATE accounts SET timezone = 'Factory' WHERE owner_id = $1", [
    a.titular,
  ]);

  expect((await ler(a, "minhaConta")).fuso).toBe("America/Sao_Paulo");
  expect(await ler(a, "fusoDaConta")).toMatchObject({ fuso: "Factory", reconhecido: false });
  expect((await ler(a, "rotinaDeHabitos")).hoje).toBe("2026-03-16");
  expect((await trocar(a, "Factory", "Europe/Lisbon")).result).toBe("applied");
  expect(await ler(a, "fusoDaConta")).toMatchObject({ fuso: "Europe/Lisbon", reconhecido: true });
});

it("trocas de fuso juntas com outro comando esperam a vez, sem impasse", {
  timeout: 60_000,
}, async () => {
  const situacoes: number[] = [];
  for (let rodada = 0; rodada < 10; rodada++) {
    const pessoa = await ambiente.pessoa();
    const recusa = (regiao: string) =>
      pessoa.comando("recusarFuso", {
        entity_id: pessoa.titular,
        observed_version: 1,
        changes: { declined_timezone: { seen: null, next: regiao } },
      });
    const tarefa = pessoa.comando("criarTarefa", {
      entity_id: ambiente.novoId(),
      changes: { title: { next: "Sintética" }, description: { next: "" }, due_on: { next: null } },
    });
    const juntos = await Promise.all([recusa("Europe/Lisbon"), recusa("Asia/Tokyo"), tarefa]);
    situacoes.push(...juntos.map(({ status }) => status));
  }
  expect(situacoes.filter((status) => status !== 200)).toEqual([]);
});
