/**
 * Sonda MC18-02: dinheiro, baixa com lançamento, migração, queda no meio e valores ocultos.
 *
 * Destino: apps/web/tests/sonda-mc18-02.banco.test.ts
 * Comando:
 *   pnpm vitest run apps/web/tests/sonda-mc18-02.banco.test.ts --project banco --maxWorkers=1 --disableConsoleIntercept
 *
 * Esperado em 1529b08d e em d0267491:
 *   VERMELHOS, e são achados: "ACHADO 1" e "ACHADO 2".
 *   VERDES: todos os outros. Um vermelho neles é defeito que a leitura não viu.
 */
import { readFileSync } from "node:fs";
import type { Contexto } from "@app/servidor/modulo";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
// O relógio de prova parte de 16/03/2026, 11h em São Paulo.
let comeco: number;
beforeEach(async () => {
  comeco ??= Date.parse(ambiente.relogio.agora());
  ambiente.relogio.avancar(comeco - Date.parse(ambiente.relogio.agora()));
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const HOJE = "2026-03-16";
type Mudancas = Record<string, { seen?: unknown; next: unknown }>;
const novos = (campos: Record<string, unknown>): Mudancas =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));

async function pedir(
  pessoa: Pessoa,
  comando: string,
  entity_id: string,
  observed_version: number | null,
  changes: Mudancas,
) {
  const r = await pessoa.comando(comando, { entity_id, observed_version, changes });
  expect(r.status, `${comando} ${JSON.stringify(r.corpo)}`).toBe(200);
  return r.corpo.receipt as { result: string; code: string | null; conflicts: unknown[] };
}
async function aplicar(...pedido: Parameters<typeof pedir>) {
  const recibo = await pedir(...pedido);
  expect(recibo, pedido[1]).toMatchObject({ result: "applied" });
}

async function banco(pessoa: Pessoa, nome = "Corrente", saldo = 100_000) {
  const id = ambiente.novoId();
  await aplicar(
    pessoa,
    "criarContaBancaria",
    id,
    null,
    novos({ name: nome, kind: "corrente", initial_cents: saldo }),
  );
  return id;
}
async function aPagar(pessoa: Pessoa, valor = 10_000, nome = "Internet") {
  const id = ambiente.novoId();
  await aplicar(
    pessoa,
    "criarContaAPagar",
    id,
    null,
    novos({ name: nome, amount_cents: valor, due_on: HOJE, alert_time: null }),
  );
  return id;
}
const baixa = (conta: string | null = null, dia = HOJE): Mudancas => ({
  paid_on: { seen: null, next: dia },
  account_id: { seen: null, next: conta },
  category: { seen: null, next: null },
});
const extrato = async (pessoa: Pessoa) => (await pessoa.consulta("extratoDoMes")).corpo.data;
const detalhe = async (pessoa: Pessoa, id: string) =>
  (await pessoa.consulta("detalheDaConta", { id })).corpo.data;
const vivos = (pessoa: Pessoa) =>
  Promise.all([
    ambiente.comoAdmin(
      `SELECT id, amount_cents, paid_on::text AS dia FROM bill_payments
        WHERE owner_id = $1 AND undone_at IS NULL ORDER BY id`,
      [pessoa.titular],
    ),
    ambiente.comoAdmin(
      `SELECT id, amount_cents, occurred_on::text AS dia FROM ledger_entries
        WHERE owner_id = $1 AND origin = 'conta_a_pagar' AND deleted_at IS NULL ORDER BY id`,
      [pessoa.titular],
    ),
  ]);

describe("valor de uma conta já paga", () => {
  it("ACHADO 1: corrigir o valor de uma conta paga muda o que se vê, ou é recusado", async () => {
    const id = await aPagar(a, 10_000);
    await aplicar(a, "pagarConta", id, 1, baixa(await banco(a)));
    const antes = await detalhe(a, id);
    // O mesmo que a janela manda: o visto é o valor que ela mostrou.
    const recibo = await pedir(a, "editarContaAPagar", id, antes.version, {
      amount_cents: { seen: antes.valor, next: 12_000 },
    });
    const depois = await detalhe(a, id);
    // Hoje: "applied", e a tela, o saldo e o resultado seguem em 10.000.
    if (recibo.result === "applied") expect.soft(depois.valor).toBe(12_000);

    // E a segunda tentativa nunca mais passa: a tela mostra 10.000, e o guardado é 12.000.
    const outra = await pedir(a, "editarContaAPagar", id, depois.version, {
      amount_cents: { seen: depois.valor, next: 13_000 },
    });
    expect(outra.result).not.toBe("conflict");
  });

  it("ACHADO 2: pagar vendo R$ 100 não registra os R$ 200 que outro aparelho pôs", async () => {
    const id = await aPagar(a, 10_000);
    const visto = await detalhe(a, id);
    await aplicar(a, "editarContaAPagar", id, 1, { amount_cents: { seen: 10_000, next: 20_000 } });
    const recibo = await pedir(a, "pagarConta", id, visto.version, baixa());
    const [pagamentos] = await vivos(a);
    // Hoje: "applied", com 20.000 no pagamento, sem dizer nada a quem viu 10.000.
    expect({ result: recibo.result, valores: pagamentos.map((p) => p.amount_cents) }).not.toEqual({
      result: "applied",
      valores: [20_000],
    });
  });
});

describe("dois aparelhos e queda no meio", () => {
  it("duas baixas ao mesmo tempo, com pedidos diferentes, dão um pagamento e um lançamento", async () => {
    const conta = await banco(a);
    const id = await aPagar(a);
    await Promise.all(
      Array.from({ length: 6 }, () => a.comando("pagarConta", {
        entity_id: id,
        observed_version: 1,
        changes: baixa(conta),
      })),
    );
    const [pagamentos, lancamentos] = await vivos(a);
    expect(pagamentos).toHaveLength(1);
    expect(lancamentos).toEqual(pagamentos);
    expect((await extrato(a)).saldo).toBe(90_000);
  });

  it("o mesmo envelope repetido não repete, e o recibo volta igual", async () => {
    const id = await aPagar(a);
    const envelope = a.envelope("pagarConta", {
      entity_id: id,
      observed_version: 1,
      changes: baixa(),
    });
    const respostas = await Promise.all([a.enviar(envelope), a.enviar(envelope)]);
    respostas.push(await a.enviar(envelope));
    expect(new Set(respostas.map(({ corpo }) => JSON.stringify(corpo.receipt))).size).toBe(1);
    expect((await vivos(a))[1]).toHaveLength(1);
  });

  it("se o lançamento falha, a baixa não fica, nada vai ao registro, e o reenvio conserta", async () => {
    const id = await aPagar(a, 7_654_321, "Nome que nao pode vazar");
    await ambiente.comoAdmin(
      `CREATE FUNCTION falha_de_prova() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN RAISE EXCEPTION 'falha de prova'; END $$`,
      [],
    );
    await ambiente.comoAdmin(
      `CREATE TRIGGER falha_de_prova BEFORE INSERT ON ledger_entries
         FOR EACH ROW EXECUTE FUNCTION falha_de_prova()`,
      [],
    );
    const envelope = a.envelope("pagarConta", {
      entity_id: id,
      observed_version: 1,
      changes: baixa(),
    });
    let resposta: Awaited<ReturnType<Pessoa["enviar"]>>;
    try {
      resposta = await a.enviar(envelope);
    } finally {
      await ambiente.comoAdmin("DROP TRIGGER falha_de_prova ON ledger_entries", []);
      await ambiente.comoAdmin("DROP FUNCTION falha_de_prova()", []);
    }
    expect(resposta.status).toBeGreaterThanOrEqual(500);
    expect(await vivos(a)).toEqual([[], []]);
    expect((await detalhe(a, id)).pagaEm).toBeNull();
    const escrito = JSON.stringify([resposta.corpo, ambiente.diagnosticos]);
    expect(escrito).not.toMatch(/7654321|76\.543|Nome que nao pode vazar/);

    expect((await a.enviar(envelope)).corpo.receipt.result).toBe("applied");
    const [pagamentos, lancamentos] = await vivos(a);
    expect(pagamentos).toHaveLength(1);
    expect(lancamentos).toEqual(pagamentos);
  });
});

describe("migração das baixas antigas, com o papel que migra", () => {
  it("cria um para cada baixa viva, também de conta excluída, sem repetir nem perder", async () => {
    const viva = await aPagar(a, 111);
    const excluida = await aPagar(a, 222);
    const desfeita = await aPagar(a, 333);
    const nova = await aPagar(a, 444);
    for (const id of [viva, excluida, desfeita]) {
      await aplicar(a, "pagarConta", id, 1, baixa());
    }
    await aplicar(a, "excluirContaAPagar", excluida, 2, {});
    await aplicar(a, "desfazerPagamento", desfeita, 2, { paid_on: { seen: HOJE, next: null } });
    // Como estava antes do MC18-02: pagamento sem lançamento.
    await ambiente.comoAdmin("DELETE FROM ledger_entries WHERE owner_id = $1", [a.titular]);
    // Esta já nasceu com lançamento, com o código novo.
    await aplicar(a, "pagarConta", nova, 1, baixa());

    const migracao = readFileSync(
      new URL("../../../infra/banco/migracoes/202612271080_lancamentos.sql", import.meta.url),
      "utf8",
    );
    const copia = /^INSERT INTO ledger_entries[\s\S]*?DO NOTHING;$/m.exec(migracao)?.[0];
    if (!copia) throw new Error("O trecho da migração mudou.");
    // O papel de verdade, e não o superusuário: com FORCE ROW LEVEL SECURITY, sem passar pelas
    // políticas ele leria zero linhas, sem erro.
    const migrador = new pg.Client(ambiente.configuracao("app_migrator"));
    await migrador.connect();
    try {
      expect((await migrador.query(copia)).rowCount).toBeGreaterThanOrEqual(2);
      expect((await migrador.query(copia)).rowCount).toBe(0);
    } finally {
      await migrador.end();
    }
    const [pagamentos, lancamentos] = await vivos(a);
    expect(lancamentos).toEqual(pagamentos);
    expect(lancamentos.map((l) => l.amount_cents).sort()).toEqual([111, 222, 444]);
  });
});

describe("virada do dia no fuso da conta", () => {
  it("o previsto de amanhã passa a valer à meia-noite de cada conta, e não antes", async () => {
    const manaus = await ambiente.pessoa({ fuso: "America/Manaus" });
    for (const pessoa of [a, manaus]) {
      const conta = await banco(pessoa);
      await aplicar(
        pessoa,
        "criarLancamento",
        ambiente.novoId(),
        null,
        novos({
          kind: "saida",
          amount_cents: 1_000,
          occurred_on: "2026-03-17",
          description: "Amanhã",
          category: null,
          account_id: conta,
          destination_id: null,
        }),
      );
    }
    const saldos = async () => [(await extrato(a)).saldo, (await extrato(manaus)).saldo];
    const em = (momento: string) =>
      ambiente.relogio.avancar(Date.parse(momento) - Date.parse(ambiente.relogio.agora()));
    em("2026-03-17T02:59:59.000Z");
    expect(await saldos()).toEqual([100_000, 100_000]);
    em("2026-03-17T03:00:00.000Z");
    expect(await saldos()).toEqual([99_000, 100_000]);
    em("2026-03-17T04:00:00.000Z");
    expect(await saldos()).toEqual([99_000, 99_000]);
  });
});

describe("valores ocultos", () => {
  const NUMEROS = /7654321|2345678|1234567|5308643|76\.?543|23\.?456|12\.?345|53\.?086/;
  /** Identificador e instante podem ter os mesmos algarismos por acaso: saem antes da busca. */
  const limpar = (valor: unknown) =>
    JSON.stringify(valor)
      .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "")
      .replace(/\d{4}-\d{2}-\d{2}T[\d:.+Z-]+/g, "");

  it("nem recibo guardado, diário, fila, aviso ou registro têm número; a cópia tem todos", async () => {
    const conta = await banco(a, "Corrente", 7_654_321);
    const id = await aPagar(a, 1_234_567, "Aluguel");
    const lancamento = ambiente.novoId();
    await aplicar(
      a,
      "criarLancamento",
      lancamento,
      null,
      novos({
        kind: "saida",
        amount_cents: 2_345_678,
        occurred_on: HOJE,
        description: "Compra",
        category: null,
        account_id: conta,
        destination_id: null,
      }),
    );
    await aplicar(a, "mudarValoresOcultos", a.titular, 1, { hidden: { seen: false, next: true } });

    const respostas: unknown[] = [];
    for (const nome of ["contasDoMes", "contasDoPainel", "extratoDoMes", "centralDeAvisos"]) {
      respostas.push((await a.consulta(nome)).corpo);
    }
    respostas.push((await a.consulta("detalheDaConta", { id })).corpo);
    // Conflito de verdade em cada campo de dinheiro, com a preferência ligada.
    const errado = { seen: 1, next: 2 };
    for (const [comando, alvo, changes] of [
      ["editarContaAPagar", id, { amount_cents: errado }],
      ["editarLancamento", lancamento, { amount_cents: errado }],
      ["editarContaBancaria", conta, { initial_cents: errado }],
    ] as const) {
      const recibo = await pedir(a, comando, alvo, 1, changes);
      expect(recibo.result, comando).toBe("conflict");
      respostas.push(recibo);
    }
    await aplicar(a, "pagarConta", id, 1, baixa(conta));
    respostas.push(await vivosSemValor());
    expect(limpar(respostas)).not.toMatch(NUMEROS);

    const guardados = await Promise.all(
      ["operation_receipts", "change_log", "jobs", "notices"].map((tabela) =>
        ambiente.comoAdmin(`SELECT to_jsonb(t) - 'digest' AS linha FROM ${tabela} t WHERE owner_id = $1`, [
          a.titular,
        ]),
      ),
    );
    const limpo = limpar([guardados, ambiente.diagnosticos]);
    expect(limpo).not.toMatch(NUMEROS);
    expect(limpo).not.toMatch(/Aluguel|Compra|Corrente/);

    const financas = MODULOS.find((modulo) => modulo.id === "financas");
    const copia = await ambiente.banco.comoPessoa(a.titular, (transacao) =>
      (financas?.dadosDaConta as { exportar(c: Contexto): Promise<unknown> }).exportar({
        banco: transacao,
        titular: a.titular,
        agora: ambiente.relogio.agora(),
        fuso: "America/Sao_Paulo",
      } as unknown as Contexto),
    );
    for (const numero of ["7654321", "2345678", "1234567"]) {
      expect(JSON.stringify(copia), numero).toContain(numero);
    }
  });

  /** Só para o caso passar por uma leitura depois da baixa, ainda com tudo oculto. */
  async function vivosSemValor() {
    return [(await a.consulta("contasDoPainel")).corpo, (await a.consulta("extratoDoMes")).corpo];
  }
});

describe("sequências sorteadas", () => {
  /** mulberry32. */
  const sorteio = (semente: number) => () => {
    semente = (semente + 0x6d2b79f5) | 0;
    let t = Math.imul(semente ^ (semente >>> 15), 1 | semente);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  it.each([1, 7, 42])(
    "semente %i: baixa e lançamento andam juntos, e o saldo é o do banco de dados",
    async (semente) => {
      const acaso = sorteio(semente);
      const um = <T>(lista: readonly T[]) => lista[Math.floor(acaso() * lista.length)] as T;
      const bancos = [await banco(a), await banco(a, "Poupança", -5_000)];
      const contas: string[] = [];
      const lancamentos: string[] = [];
      const dias = ["2026-02-28", "2026-03-01", "2026-03-15", HOJE, "2026-03-17", "2026-04-01"];
      const feitos: Record<string, number> = {};
      const versao = async (tabela: string, id: string) =>
        (await ambiente.comoAdmin<{ version: number }>(
          `SELECT version FROM ${tabela} WHERE owner_id = $1 AND id = $2`,
          [a.titular, id],
        ))[0]?.version ?? 1;

      for (let passo = 0; passo < 120; passo++) {
        const acao = um([
          "aPagar", "pagar", "pagar", "pagarJunto", "desfazer", "desfazer", "valor", "excluir",
          "restaurar", "lancar", "lancar", "editarLancamento", "excluirLancamento",
          "restaurarLancamento", "contaDaBaixa", "valorDaBaixa",
        ] as const);
        const id = contas.length ? um(contas) : null;
        const l = lancamentos.length ? um(lancamentos) : null;
        const recibos: { result: string }[] = [];
        if (acao === "aPagar") contas.push(await aPagar(a, 1 + Math.floor(acaso() * 90_000)));
        else if (acao === "lancar") {
          const kind = um(["entrada", "saida", "transferencia"] as const);
          const novo = ambiente.novoId();
          const [de, para] = acaso() < 0.5 ? bancos : [...bancos].reverse();
          await aplicar(a, "criarLancamento", novo, null, novos({
            kind,
            amount_cents: 1 + Math.floor(acaso() * 90_000),
            occurred_on: um(dias),
            description: "Sorteado",
            category: null,
            account_id: kind === "transferencia" ? de : um([null, de]),
            destination_id: kind === "transferencia" ? para : null,
          }));
          lancamentos.push(novo);
        } else if (acao === "pagar" && id) {
          recibos.push(await pedir(a, "pagarConta", id, await versao("bills", id),
            baixa(um([null, ...bancos]), um(["2026-03-01", "2026-03-15", HOJE]))));
        } else if (acao === "pagarJunto" && id) {
          const v = await versao("bills", id);
          const respostas = await Promise.all([1, 2, 3].map(() => a.comando("pagarConta", {
            entity_id: id, observed_version: v, changes: baixa(bancos[0]),
          })));
          for (const r of respostas) {
            expect(r.status).toBe(200);
            recibos.push(r.corpo.receipt);
          }
        } else if (acao === "desfazer" && id) {
          const pagaEm = (await detalhe(a, id))?.pagaEm;
          if (pagaEm) recibos.push(await pedir(a, "desfazerPagamento", id, await versao("bills", id),
            { paid_on: { seen: pagaEm, next: null } }));
        } else if (acao === "valor" && id) {
          const [linha] = await ambiente.comoAdmin<{ amount_cents: number }>(
            "SELECT amount_cents FROM bills WHERE owner_id = $1 AND id = $2", [a.titular, id]);
          recibos.push(await pedir(a, "editarContaAPagar", id, await versao("bills", id),
            { amount_cents: { seen: linha?.amount_cents, next: 1 + Math.floor(acaso() * 90_000) } }));
        } else if (acao === "excluir" && id) {
          recibos.push(await pedir(a, "excluirContaAPagar", id, await versao("bills", id), {}));
        } else if (acao === "restaurar" && id) {
          recibos.push(await pedir(a, "restaurarContaAPagar", id, await versao("bills", id),
            { deleted: { seen: true, next: false } }));
        } else if (acao === "editarLancamento" && l) {
          const [linha] = await ambiente.comoAdmin<{ dia: string }>(
            "SELECT occurred_on::text AS dia FROM ledger_entries WHERE owner_id = $1 AND id = $2",
            [a.titular, l]);
          recibos.push(await pedir(a, "editarLancamento", l, await versao("ledger_entries", l),
            { occurred_on: { seen: linha?.dia, next: um(dias) } }));
        } else if (acao === "excluirLancamento" && l) {
          recibos.push(await pedir(a, "excluirLancamento", l, await versao("ledger_entries", l), {}));
        } else if (acao === "restaurarLancamento" && l) {
          recibos.push(await pedir(a, "restaurarLancamento", l, await versao("ledger_entries", l),
            { deleted: { seen: true, next: false } }));
        } else if (acao === "contaDaBaixa" || acao === "valorDaBaixa") {
          const [linha] = await ambiente.comoAdmin<{ id: string; account_id: string | null; amount_cents: number }>(
            `SELECT id, account_id, amount_cents FROM ledger_entries
              WHERE owner_id = $1 AND origin = 'conta_a_pagar' AND deleted_at IS NULL
              ORDER BY id LIMIT 1`, [a.titular]);
          if (linha) {
            const recibo = await pedir(a, "editarLancamento", linha.id,
              await versao("ledger_entries", linha.id),
              acao === "contaDaBaixa"
                ? { account_id: { seen: linha.account_id, next: um([null, ...bancos]) } }
                : { amount_cents: { seen: linha.amount_cents, next: linha.amount_cents + 1 } });
            if (acao === "valorDaBaixa") expect(recibo.result).toBe("rejected");
            recibos.push(recibo);
          }
        }
        for (const { result } of recibos) {
          feitos[`${acao}:${result}`] = (feitos[`${acao}:${result}`] ?? 0) + 1;
        }

        const quando = `semente ${semente}, passo ${passo}, ${acao}`;
        const [pagamentos, daBaixa] = await vivos(a);
        expect(daBaixa, quando).toEqual(pagamentos);

        // O saldo, contado de novo pelo banco, sem passar pelas regras do módulo.
        const conferidas = await ambiente.comoAdmin<{ id: string; saldo: number }>(
          `SELECT b.id, (b.initial_cents + coalesce(sum(
             CASE WHEN l.kind = 'entrada' OR l.destination_id = b.id THEN l.amount_cents
                  ELSE -l.amount_cents END), 0))::int AS saldo
             FROM bank_accounts b
             LEFT JOIN ledger_entries l ON l.owner_id = b.owner_id AND l.deleted_at IS NULL
               AND l.occurred_on <= $2::date AND (l.account_id = b.id OR l.destination_id = b.id)
            WHERE b.owner_id = $1 GROUP BY b.id, b.initial_cents`,
          [a.titular, HOJE],
        );
        const [mes] = await ambiente.comoAdmin<{ resultado: number }>(
          `SELECT coalesce(sum(CASE kind WHEN 'entrada' THEN amount_cents
                                         WHEN 'saida' THEN -amount_cents ELSE 0 END), 0)::int AS resultado
             FROM ledger_entries WHERE owner_id = $1 AND deleted_at IS NULL
              AND occurred_on BETWEEN '2026-03-01' AND $2::date`,
          [a.titular, HOJE],
        );
        const lido = await extrato(a);
        const porConta = Object.fromEntries(
          lido.contasBancarias.map((c: { id: string; saldo: number }) => [c.id, c.saldo]),
        );
        expect(porConta, quando).toEqual(
          Object.fromEntries(conferidas.map(({ id: doBanco, saldo }) => [doBanco, saldo])),
        );
        expect(lido.saldo, quando).toBe(conferidas.reduce((soma, { saldo }) => soma + saldo, 0));
        expect(lido.resultado, quando).toBe(mes?.resultado);
        expect((await a.consulta("contasDoPainel")).corpo.data.saldo, quando).toBe(lido.saldo);
      }
      // A sequência tem de ter exercitado o que interessa.
      console.log(`semente ${semente}`, JSON.stringify(feitos));
      expect(feitos["pagar:applied"] ?? 0).toBeGreaterThan(1);
      expect(feitos["desfazer:applied"] ?? 0).toBeGreaterThan(1);
    },
    180_000,
  );
});
