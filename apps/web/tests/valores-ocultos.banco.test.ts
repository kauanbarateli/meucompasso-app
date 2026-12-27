/** Com os valores ocultos, nenhum número sai do serviço (MC18-02). */
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
let conta: string;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
  const novos = (campos: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));
  const banco = ambiente.novoId();
  conta = ambiente.novoId();
  const meta = ambiente.novoId();
  const cartao = ambiente.novoId();
  for (const [comando, entity_id, campos] of [
    ["criarContaBancaria", banco, { name: "Corrente", kind: "corrente", initial_cents: 7654321 }],
    [
      "criarLancamento",
      ambiente.novoId(),
      {
        kind: "saida",
        amount_cents: 2345678,
        occurred_on: "2026-03-16",
        description: "Compra",
        category: "outros",
        account_id: banco,
        destination_id: null,
      },
    ],
    [
      "criarContaAPagar",
      conta,
      { name: "Aluguel", amount_cents: 1234567, due_on: "2026-03-20", alert_time: "09:00" },
    ],
    ["criarOrcamento", ambiente.novoId(), { month: "2026-03", limits: { outros: 3456789 } }],
    ["criarMeta", meta, { name: "Viagem", target_cents: 4567891, due_on: "2026-12-31" }],
    [
      "registrarAporte",
      ambiente.novoId(),
      { goal_id: meta, amount_cents: 1357913, contributed_on: "2026-03-16" },
    ],
    ["criarCartao", cartao, { name: "Cartão", closing_day: 25, due_day: 5 }],
    [
      "criarCompra",
      ambiente.novoId(),
      {
        card_id: cartao,
        description: "Geladeira",
        category: "outros",
        amount_cents: 8642097,
        installments: 1,
        bought_on: "2026-03-16",
      },
    ],
  ] as const) {
    const feito = await a.comando(comando, { entity_id, changes: novos(campos) });
    expect(feito.corpo.receipt.result, comando).toBe("applied");
  }
});
afterAll(() => ambiente?.fechar());

/** Os valores e as somas, em centavos e escritos. */
const NUMEROS =
  /7654321|2345678|1234567|5308643|3456789|4567891|1357913|76\.543|23\.456|12\.345|53\.086|34\.567|45\.678|13\.579|8642097|86\.420/;
const CONSULTAS = [
  "contasDoMes",
  "contasDoPainel",
  "extratoDoMes",
  "gastosDoPeriodo",
  "previsaoDoMes",
  "orcamentoDoMes",
  "metasDaConta",
  "cartoes",
  "centralDeAvisos",
  "preferenciasDeAvisos",
] as const;

const ocultar = (pessoa: Pessoa, versao: number, hidden: boolean) =>
  pessoa.comando("mudarValoresOcultos", {
    entity_id: pessoa.titular,
    observed_version: versao,
    changes: { hidden: { seen: !hidden, next: hidden } },
  });

async function respostas(pessoa: Pessoa) {
  const corpos: unknown[] = [];
  for (const nome of CONSULTAS) corpos.push((await pessoa.consulta(nome)).corpo);
  corpos.push((await pessoa.consulta("detalheDaConta", { id: conta })).corpo);
  corpos.push((await pessoa.consulta("gastosDoPeriodo", { periodo: "semana" })).corpo);
  corpos.push((await pessoa.consulta("gastosDoDia", { dia: "2026-03-16" })).corpo);
  corpos.push((await pessoa.consulta("previaDosAvisos", { fuso: "America/Manaus" })).corpo);
  return JSON.stringify(corpos);
}

describe("valores ocultos", () => {
  it("à vista, os números vêm; ocultos, nem nas consultas nem nas recusas", async () => {
    expect(await respostas(a)).toMatch(NUMEROS);

    expect((await ocultar(a, 1, true)).corpo.receipt.result).toBe("applied");
    expect(await respostas(a)).not.toMatch(NUMEROS);

    const recusas = [
      await a.comando("pagarConta", {
        entity_id: conta,
        observed_version: 1,
        changes: { paid_on: { seen: null, next: "2026-12-31" } },
      }),
      await a.comando("editarContaAPagar", {
        entity_id: conta,
        observed_version: 1,
        changes: { amount_cents: { seen: 1, next: 2 } },
      }),
    ];
    expect(recusas.map(({ corpo }) => corpo.receipt.result)).toEqual(["rejected", "conflict"]);
    expect(JSON.stringify(recusas.map(({ corpo }) => corpo))).not.toMatch(NUMEROS);
  });

  it("a preferência continua ligada, é de cada conta, e mostrar traz os números de novo", async () => {
    const lida = async (pessoa: Pessoa) => (await pessoa.consulta("extratoDoMes")).corpo.data;
    expect(await lida(a)).toMatchObject({
      oculto: true,
      temContasBancarias: true,
      saldo: null,
      resultado: null,
      lancamentos: [],
    });
    expect(await lida(b)).toMatchObject({ oculto: false, temContasBancarias: false, saldo: null });

    const deOutro = await b.comando("mudarValoresOcultos", {
      entity_id: a.titular,
      observed_version: 2,
      changes: { hidden: { seen: true, next: false } },
    });
    expect(deOutro.corpo.receipt).toMatchObject({ code: "nao_encontrado" });

    await ocultar(a, 2, false);
    expect(await lida(a)).toMatchObject({ oculto: false, saldo: 5308643 });
  });
});
