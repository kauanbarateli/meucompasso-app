/** Conta a pagar pela API, com o aviso na Central e o relógio controlado (MC18-01). */
import { respostaCentral } from "@app/avisos/contrato";
import { respostaDoMes, respostaDoPainel } from "@app/financas/contrato";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
let comeco: number;
beforeEach(async () => {
  comeco = Date.parse(ambiente.relogio.agora());
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
// Cada teste parte de 16/03/2026, 11h em São Paulo.
afterEach(() => ambiente.relogio.avancar(comeco - Date.parse(ambiente.relogio.agora())));
afterAll(() => ambiente?.fechar());

const ate = (momento: string) =>
  ambiente.relogio.avancar(Date.parse(momento) - Date.parse(ambiente.relogio.agora()));
const fila = () =>
  criarExecutor({
    ...ambiente.fontes,
    modulos: MODULOS.filter(({ id }) => id === "avisos"),
  }).executar();

/** 17h de 16/03 em São Paulo. */
const AS_17 = "2026-03-16T20:00:00.000Z";

async function aplicar(pessoa: Pessoa, comando: string, dados: Record<string, unknown>) {
  const resposta = await pessoa.comando(comando, dados);
  expect(resposta.corpo.receipt, comando).toMatchObject({ result: "applied" });
}

async function criar(
  pessoa: Pessoa,
  {
    nome = "Energia elétrica",
    valor = 14800,
    vencimento = "2026-03-16",
    hora = "17:00" as string | null,
  } = {},
) {
  const id = ambiente.novoId();
  await aplicar(pessoa, "criarContaAPagar", {
    entity_id: id,
    changes: {
      name: { next: nome },
      amount_cents: { next: valor },
      due_on: { next: vencimento },
      alert_time: { next: hora },
    },
  });
  return id;
}

/** Como a janela: a baixa leva o valor que a pessoa viu. */
const pagar = (pessoa: Pessoa, id: string, versao = 1, dia = "2026-03-16", visto = 14800) =>
  pessoa.comando("pagarConta", {
    entity_id: id,
    observed_version: versao,
    changes: {
      paid_on: { seen: null, next: dia },
      amount_cents: { seen: visto, next: visto },
    },
  });
const desfazer = (pessoa: Pessoa, id: string, versao: number) =>
  aplicar(pessoa, "desfazerPagamento", {
    entity_id: id,
    observed_version: versao,
    changes: { paid_on: { seen: "2026-03-16", next: null } },
  });

const doMes = async (pessoa: Pessoa, mes = "2026-03") =>
  respostaDoMes.parse((await pessoa.consulta("contasDoMes", { mes })).corpo.data);
const noPainel = async (pessoa: Pessoa) =>
  respostaDoPainel.parse((await pessoa.consulta("contasDoPainel")).corpo.data);
const central = async (pessoa: Pessoa) =>
  respostaCentral.parse((await pessoa.consulta("centralDeAvisos")).corpo.data);
const pagamentos = (pessoa: Pessoa) =>
  ambiente.comoAdmin("SELECT * FROM bill_payments WHERE owner_id = $1", [pessoa.titular]);

describe("baixa", () => {
  it("paga duas vezes, uma depois da outra ou ao mesmo tempo, gera um pagamento", async () => {
    const id = await criar(a);
    const respostas = await Promise.all([pagar(a, id), pagar(a, id)]);
    await pagar(a, id);

    expect(respostas.map(({ corpo }) => corpo.receipt.result)).toEqual(["applied", "applied"]);
    expect(await pagamentos(a)).toHaveLength(1);
  });

  it("tira do total, continua no mês como paga, e desfazer devolve", async () => {
    const id = await criar(a);
    await criar(a, { nome: "Internet", valor: 11990, vencimento: "2026-03-18", hora: null });
    expect(await doMes(a)).toMatchObject({ aPagar: 26790 });

    await pagar(a, id);
    expect(await doMes(a)).toMatchObject({
      aPagar: 11990,
      contas: [{ nome: "Energia elétrica", pagaEm: "2026-03-16" }, { nome: "Internet" }],
    });
    expect((await noPainel(a)).linhas).toMatchObject([{ nome: "Internet" }]);

    await desfazer(a, id, 2);
    expect(await doMes(a)).toMatchObject({ aPagar: 26790 });
    expect(await pagamentos(a)).toMatchObject([{ amount_cents: 14800 }]);
    expect((await pagamentos(a))[0]).toHaveProperty("undone_at", expect.anything());
  });

  it("recusa data no futuro e um segundo dia para a conta paga", async () => {
    const id = await criar(a);
    expect((await pagar(a, id, 1, "2026-03-17")).corpo.receipt).toMatchObject({
      code: "pagamento_no_futuro",
    });
    await pagar(a, id);
    const outra = await a.comando("pagarConta", {
      entity_id: id,
      observed_version: 2,
      changes: { paid_on: { seen: "2026-03-16", next: "2026-03-15" } },
    });
    expect(outra.corpo.receipt).toMatchObject({ code: "ja_paga" });
  });

  it("corrigir o valor de uma conta paga é recusado, e desfeito o pagamento ele muda", async () => {
    const id = await criar(a);
    await pagar(a, id);
    const corrigir = (versao: number) =>
      a.comando("editarContaAPagar", {
        entity_id: id,
        observed_version: versao,
        changes: { amount_cents: { seen: 14800, next: 12000 } },
      });
    expect((await corrigir(2)).corpo.receipt).toMatchObject({ code: "valor_de_conta_paga" });
    await desfazer(a, id, 2);
    expect((await corrigir(3)).corpo.receipt).toMatchObject({ result: "applied" });
    expect(await doMes(a)).toMatchObject({ aPagar: 12000 });
  });

  it("não paga um valor que a pessoa não viu", async () => {
    const id = await criar(a);
    await aplicar(a, "editarContaAPagar", {
      entity_id: id,
      observed_version: 1,
      changes: { amount_cents: { seen: 14800, next: 20000 } },
    });
    expect((await pagar(a, id)).corpo.receipt).toMatchObject({
      result: "conflict",
      conflicts: [{ field: "amount_cents" }],
    });
    // Sem o valor (oculto na tela), a versão velha também não paga.
    const semValor = await a.comando("pagarConta", {
      entity_id: id,
      observed_version: 1,
      changes: { paid_on: { seen: null, next: "2026-03-16" } },
    });
    expect(semValor.corpo.receipt).toMatchObject({ result: "conflict" });
    expect(await pagamentos(a)).toEqual([]);

    expect((await pagar(a, id, 2, "2026-03-16", 20000)).corpo.receipt.result).toBe("applied");
    expect(await pagamentos(a)).toMatchObject([{ amount_cents: 20000 }]);
  });

  it("soma dez contas de dez centavos como um real", async () => {
    for (let numero = 0; numero < 10; numero++) {
      await criar(a, { nome: `Conta ${numero}`, valor: 10, hora: null });
    }
    expect(await doMes(a)).toMatchObject({ aPagar: 100 });
    expect(await noPainel(a)).toMatchObject({ faltam: 6 });
  });
});

describe("aviso por e-mail", () => {
  it("marca a ocorrência uma vez somente para a conta que ativou o canal", async () => {
    const preferencia = ambiente.novoId();
    await aplicar(a, "criarPreferenciaDeAviso", {
      entity_id: preferencia,
      changes: {
        item_type: { next: "contaapagar" },
        enabled: { next: true },
        email_enabled: { next: true },
      },
    });
    await criar(a);
    await criar(b);
    await fila();
    ate(AS_17);
    await fila();
    const linhas = await ambiente.comoAdmin<{
      owner_id: string;
      email_pending: boolean;
      email_requested: boolean;
    }>(
      "SELECT owner_id, email_pending, email_requested FROM notices WHERE owner_id = ANY($1::uuid[])",
      [[a.titular, b.titular]],
    );
    expect(linhas.find((linha) => linha.owner_id === a.titular)).toMatchObject({
      email_pending: true,
      email_requested: true,
    });
    expect(linhas.find((linha) => linha.owner_id === b.titular)).toMatchObject({
      email_pending: false,
      email_requested: false,
    });
    await fila();
    expect(
      await ambiente.comoAdmin("SELECT id FROM notices WHERE owner_id = $1 AND email_pending", [
        a.titular,
      ]),
    ).toHaveLength(1);
  });
});

describe("aviso da conta a pagar", () => {
  it("aparece na Central com o nome e a hora, e toca", async () => {
    const id = await criar(a);
    // O horário é campo da conta: quem marca o aviso é a fila, que roda depois da resposta.
    await fila();
    expect((await central(a)).proximos).toMatchObject([
      { tipo: "contaapagar", item: id, titulo: "Energia elétrica", horario: AS_17 },
    ]);
    ate(AS_17);
    await fila();
    expect((await central(a)).historico).toMatchObject([{ item: id, atrasado: false }]);
  });

  it("sem horário não avisa, e a conta segue no Painel", async () => {
    await criar(a, { hora: null });
    await fila();
    expect((await central(a)).proximos).toEqual([]);
    expect((await noPainel(a)).linhas).toMatchObject([{ horaDoAviso: null }]);
  });

  it("pagar antes da hora cancela; desfazer reagenda só se ainda for futuro", async () => {
    const id = await criar(a);
    await pagar(a, id);
    await fila();
    expect((await central(a)).proximos).toEqual([]);

    await desfazer(a, id, 2);
    await fila();
    expect((await central(a)).proximos).toMatchObject([{ item: id, horario: AS_17 }]);

    await pagar(a, id, 3);
    await fila();
    ate("2026-03-16T21:00:00.000Z");
    await desfazer(a, id, 4);
    await fila();
    expect(await central(a)).toMatchObject({ proximos: [], historico: [] });
  });

  it("acompanha o vencimento e o fuso", async () => {
    const id = await criar(a);
    await aplicar(a, "editarContaAPagar", {
      entity_id: id,
      observed_version: 1,
      changes: { due_on: { seen: "2026-03-16", next: "2026-03-18" } },
    });
    await fila();
    expect((await central(a)).proximos).toMatchObject([{ horario: "2026-03-18T20:00:00.000Z" }]);

    await aplicar(a, "trocarFuso", {
      entity_id: a.titular,
      observed_version: 1,
      changes: { timezone: { seen: "America/Sao_Paulo", next: "America/Manaus" } },
    });
    await fila();
    expect((await central(a)).proximos).toMatchObject([{ horario: "2026-03-18T21:00:00.000Z" }]);
  });

  it("excluir cancela o aviso, e restaurar devolve", async () => {
    const id = await criar(a);
    await aplicar(a, "excluirContaAPagar", { entity_id: id, observed_version: 1, changes: {} });
    await fila();
    expect((await central(a)).proximos).toEqual([]);
    expect((await doMes(a)).contas).toEqual([]);

    await aplicar(a, "restaurarContaAPagar", {
      entity_id: id,
      observed_version: 2,
      changes: { deleted: { seen: true, next: false } },
    });
    await fila();
    expect((await central(a)).proximos).toMatchObject([{ item: id }]);
  });

  it("não aceita um pedido de aviso à parte", async () => {
    const id = await criar(a);
    const resposta = await a.comando("marcarAviso", {
      entity_id: id,
      changes: {
        item_type: { next: "contaapagar" },
        lead: { next: "na_hora" },
        hour: { next: null },
      },
    });
    expect(resposta.corpo.receipt).toMatchObject({ code: "tipo_sem_aviso" });
  });
});

describe("contas A e B", () => {
  it("B não vê nem mexe na conta a pagar de A", async () => {
    const id = await criar(a, { nome: "Só de A" });

    expect(await doMes(b)).toMatchObject({ contas: [], vencidas: [], aPagar: 0 });
    expect((await noPainel(b)).linhas).toEqual([]);
    expect((await b.consulta("detalheDaConta", { id })).corpo.data ?? null).toBeNull();
    for (const [comando, changes] of [
      ["pagarConta", { paid_on: { seen: null, next: "2026-03-16" } }],
      ["editarContaAPagar", { name: { seen: "Só de A", next: "De B" } }],
      ["excluirContaAPagar", {}],
    ] as const) {
      const resposta = await b.comando(comando, { entity_id: id, observed_version: 1, changes });
      expect(resposta.corpo.receipt, comando).toMatchObject({ code: "nao_encontrado" });
    }
    expect(await pagamentos(a)).toEqual([]);
  });
});
