import { instante } from "@app/base/tempo";
import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Ambiente, Pessoa } from "../../testes/ambiente.ts";
import type { Contexto } from "../modulo.ts";
import { abrirFila, contar, executorDe, semear } from "./fila-apoio.ts";
import { moduloDaFila } from "./fila-de-teste.ts";

const DIA = 24 * 60 * 60_000;
let ambiente: Ambiente;
let a: Pessoa;

const limpezas: { titular: string; visiveis: number }[] = [];
let quebrarPara: string | null = null;
const lixeira = {
  ...moduloDaFila("lixeira", { gravar: async () => {} }),
  excluidos: {
    prazoEmDias: 10,
    async apagarAnteriores({ banco, titular }: Contexto, instante: string) {
      if (titular === quebrarPara) throw new Error("MARCADOR da limpeza");
      // Sem filtro de titular, de propósito: a política é a segunda barreira.
      const apagadas = await banco
        .deleteFrom("test_trash")
        .where("deleted_at", "<", instante)
        .executeTakeFirst();
      limpezas.push({ titular, visiveis: Number(apagadas.numDeletedRows) });
    },
  },
};

beforeAll(async () => {
  ambiente = await abrirFila([lixeira]);
  await ambiente.comoAdmin(`
    CREATE TABLE test_trash (owner_id uuid NOT NULL, deleted_at timestamptz NOT NULL);
    ALTER TABLE test_trash ENABLE ROW LEVEL SECURITY;
    CREATE POLICY titular ON test_trash TO app_person
      USING (owner_id = (SELECT current_owner_id()));
    GRANT SELECT, DELETE ON test_trash TO app_person;
  `);
});
beforeEach(async () => {
  await ambiente.comoAdmin("DELETE FROM jobs; DELETE FROM test_trash");
  limpezas.length = 0;
  quebrarPara = null;
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const HORA = 60 * 60_000;
/** Do processo em relação ao banco: atrasado, certo e adiantado. */
const DESVIOS = [-10 * DIA, -HORA, -1, 0, 1, HORA, 10 * DIA];
/** Com o processo certo ou adiantado, o que passou do prazo e da folga sai. */
const CERTO_OU_ADIANTADO = [0, 10 * DIA];

/** O relógio do processo: o de verdade, com o desvio pedido. */
const relogioDoProcesso = (desvio: number) => ({
  agora: () => instante(new Date(Date.now() + desvio).toISOString()),
});
const limpar = (desvio = 0) =>
  executorDe(ambiente, { relogio: relogioDoProcesso(desvio) }).limpar();
const de = (tabela: string, pessoa: Pessoa = a) =>
  contar(ambiente, tabela, `owner_id = '${pessoa.titular}'`);

/** A idade fica na linha, pelo relógio do banco: nenhum teste adianta o relógio para vencer. */
const envelhecer = (tabela: string, coluna: string, idade: string, onde = "true") =>
  ambiente.comoAdmin(`UPDATE ${tabela} SET ${coluna} = now() - $1::interval WHERE ${onde}`, [
    idade,
  ]);

const RASTROS = [
  ["operation_receipts", "recorded_at"],
  ["change_log", "changed_at"],
] as const;

/** Um recibo e uma linha do diário desta idade. */
async function rastro(idade: string) {
  const { corpo } = await a.comando("criarEfeito", { changes: { label: { next: idade } } });
  const operacao = `operation_id = '${corpo.receipt.operation_id}'`;
  for (const [tabela, coluna] of RASTROS) await envelhecer(tabela, coluna, idade, operacao);
}
const rastros = async () => [await de("operation_receipts"), await de("change_log")];

describe("permissões dos lotes", () => {
  it("lê só a posição e o prazo, sem abrir os dados das tabelas", async () => {
    for (const [tabela, prazo, privado] of [
      ["draft_keys", "expires_at", "key_bytes"],
      ["operation_receipts", "recorded_at", "owner_id"],
      ["change_log", "changed_at", "owner_id"],
      ["private_access_attempts", "updated_at", "owner_id"],
      ["private_access_epochs", "updated_at", "owner_id"],
      ["private_access_passes", "expires_at", "owner_id"],
    ] as const) {
      await expect(
        ambiente.banco.comoExecutor((banco) =>
          sql.raw(`SELECT ctid, ${prazo} FROM ${tabela} LIMIT 1`).execute(banco),
        ),
      ).resolves.toBeDefined();
      await expect(
        ambiente.banco.comoExecutor((banco) =>
          sql.raw(`SELECT ${privado} FROM ${tabela} LIMIT 1`).execute(banco),
        ),
      ).rejects.toMatchObject({ code: "42501" });
    }
  });
});

describe("chaves vencidas de rascunho", () => {
  it("limpa só o que venceu com a folga, sem dar ao executor leitura da conta ou da chave", async () => {
    await ambiente.banco.comoPessoa(a.titular, async (banco) => {
      for (const [marca, intervalo] of [
        ["a", "26 hours"],
        ["b", "23 hours"],
        ["c", "-24 hours"],
      ] as const) {
        await sql`INSERT INTO draft_keys (owner_id, browser_hash, key_bytes, trusted, expires_at)
          VALUES (${a.titular}, ${marca.repeat(43)}, ${Buffer.alloc(32, 1)}, true, now() - ${intervalo}::interval)`.execute(
          banco,
        );
      }
    });
    await expect(
      ambiente.banco.comoExecutor((banco) =>
        sql`SELECT browser_hash FROM draft_keys`.execute(banco),
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await limpar();
    const linhas = await ambiente.comoAdmin<{ browser_hash: string }>(
      "SELECT browser_hash FROM draft_keys WHERE owner_id = $1 ORDER BY browser_hash",
      [a.titular],
    );
    expect(linhas.map((linha) => linha.browser_hash)).toEqual(["b".repeat(43), "c".repeat(43)]);
  });
});

describe("recibos e diário", () => {
  it("dentro do prazo nada sai, com o relógio atrasado, certo ou adiantado", async () => {
    await rastro("90 days -1 minute");

    for (const desvio of DESVIOS) {
      await limpar(desvio);
      expect(await rastros(), `relógio em ${desvio} ms`).toEqual([1, 1]);
    }
  });

  it.each(CERTO_OU_ADIANTADO)(
    "com o processo em %i ms, saem depois do prazo de 90 dias e de um dia de folga",
    async (desvio) => {
      await rastro("90 days 12 hours");
      await limpar(desvio);
      expect(await rastros()).toEqual([1, 1]);

      await rastro("91 days 1 minute");
      await limpar(desvio);
      expect(await rastros()).toEqual([1, 1]);
    },
  );

  it("com o processo atrasado, o que ele mesmo datou dura o prazo inteiro", async () => {
    // Gravado há 85 dias por um processo 10 dias atrasado: a data ficou 95 dias atrás.
    await rastro("95 days");

    await limpar(-10 * DIA);

    expect(await rastros()).toEqual([1, 1]);
  });

  it.each(RASTROS)(
    "o banco recusa apagar %s antes dos 90 dias, peça o que pedir",
    async (tabela) => {
      await rastro("89 days 23 hours");
      await rastro("90 days 1 minute");

      await ambiente.banco.comoExecutor((banco) => sql.raw(`DELETE FROM ${tabela}`).execute(banco));

      expect(await de(tabela)).toBe(1);
    },
  );

  it("depois da limpeza, o identificador usado não volta e o pedido atrasado não age", async () => {
    const id = ambiente.novoId();
    const criacao = a.envelope("criarEfeito", {
      entity_id: id,
      changes: { label: { next: "um" } },
    });
    await a.enviar(criacao);
    const exclusao = a.envelope("excluirEfeito", { entity_id: id, observed_version: 1 });
    expect((await a.enviar(exclusao)).corpo.receipt.result).toBe("applied");
    for (const [tabela, coluna] of RASTROS) await envelhecer(tabela, coluna, "92 days");
    await limpar();
    expect(await rastros()).toEqual([0, 0]);

    const respostas = [
      await a.comando("criarEfeito", { entity_id: id, changes: { label: { next: "outra" } } }),
      // A criação e a exclusão antigas, reenviadas sem o recibo.
      await a.enviar(criacao),
      await a.comando("excluirEfeito", { entity_id: id, observed_version: 1 }),
      await a.enviar(exclusao),
    ].map(({ corpo }) => `${corpo.receipt.result}:${corpo.receipt.code}`);

    expect(respostas).toEqual([
      "rejected:invalido",
      "rejected:invalido",
      "rejected:nao_encontrado",
      "rejected:nao_encontrado",
    ]);
    expect(await de("test_effects")).toBe(0);
    // Para outra conta, o mesmo identificador é outro registro.
    const b = await ambiente.pessoa();
    const deB = await b.comando("criarEfeito", {
      entity_id: id,
      changes: { label: { next: "de B" } },
    });
    expect(deB.corpo.receipt.result).toBe("applied");
  });
});

describe("trabalhos encerrados", () => {
  const encerrado = async (status: string, idade: string) => {
    const { id } = await semear(ambiente, a, "lixeira");
    await ambiente.comoAdmin("UPDATE jobs SET status = $1 WHERE id = $2", [status, id]);
    await envelhecer("jobs", "finished_at", idade, `id = '${id}'`);
  };
  const restantes = async () =>
    (await ambiente.comoAdmin("SELECT status FROM jobs ORDER BY status")).map((l) => l.status);

  it("dentro do prazo nada sai, com o relógio atrasado, certo ou adiantado", async () => {
    await encerrado("done", "30 days -1 minute");
    await encerrado("canceled", "30 days -1 minute");
    await encerrado("failed", "90 days -1 minute");

    for (const desvio of DESVIOS) {
      await limpar(desvio);
      expect(await restantes(), `relógio em ${desvio} ms`).toEqual(["canceled", "done", "failed"]);
    }
  });

  it.each(CERTO_OU_ADIANTADO)(
    "com o processo em %i ms, saem em 30 dias, ou 90 com falha, e um dia de folga",
    async (desvio) => {
      await encerrado("done", "30 days 12 hours");
      await encerrado("canceled", "30 days 12 hours");
      await encerrado("failed", "90 days 12 hours");
      await limpar(desvio);
      expect(await restantes()).toEqual(["canceled", "done", "failed"]);

      await encerrado("canceled", "31 days 1 minute");
      await encerrado("failed", "91 days 1 minute");
      await encerrado("done", "31 days 1 minute");
      await limpar(desvio);
      expect(await restantes()).toEqual(["canceled", "done", "failed"]);
    },
  );

  it("com o processo atrasado, o que ele mesmo encerrou dura o prazo inteiro", async () => {
    // Encerrados há 25 e há 85 dias por um processo 10 dias atrasado.
    await encerrado("done", "35 days");
    await encerrado("failed", "95 days");

    await limpar(-10 * DIA);

    expect(await restantes()).toEqual(["done", "failed"]);
  });

  it("o banco recusa apagar antes do prazo, e nunca o que não terminou", async () => {
    await encerrado("done", "29 days 23 hours");
    await encerrado("failed", "89 days 23 hours");
    await encerrado("canceled", "30 days 1 minute");
    await encerrado("pending", "400 days");
    await encerrado("running", "400 days");

    await ambiente.banco.comoExecutor((banco) => sql`DELETE FROM jobs`.execute(banco));

    expect(await restantes()).toEqual(["done", "failed", "pending", "running"]);
  });
});

describe("registros excluídos", () => {
  const excluir = (pessoa: Pessoa, idade: string) =>
    ambiente.comoAdmin("INSERT INTO test_trash VALUES ($1, now() - $2::interval)", [
      pessoa.titular,
      idade,
    ]);

  it("dentro do prazo do módulo nada sai, com o relógio atrasado, certo ou adiantado", async () => {
    await excluir(a, "10 days -1 minute");

    for (const desvio of DESVIOS) {
      await limpar(desvio);
      expect(await de("test_trash"), `relógio em ${desvio} ms`).toBe(1);
    }
  });

  it.each(CERTO_OU_ADIANTADO)(
    "com o processo em %i ms, saem de vez depois do prazo e da folga, um titular por vez",
    async (desvio) => {
      const b = await ambiente.pessoa();
      await excluir(a, "10 days 12 hours");
      await excluir(a, "11 days 1 minute");
      await excluir(b, "10 days 12 hours");
      limpezas.length = 0;

      await limpar(desvio);

      expect([await de("test_trash"), await de("test_trash", b)]).toEqual([1, 1]);
      expect(limpezas.find((l) => l.titular === a.titular)?.visiveis).toBe(1);
      expect(limpezas.find((l) => l.titular === b.titular)?.visiveis).toBe(0);
    },
  );

  it("com o processo atrasado, o que ele mesmo excluiu dura o prazo inteiro", async () => {
    // Excluído há 5 dias por um processo 10 dias atrasado.
    await excluir(a, "15 days");

    await limpar(-10 * DIA);

    expect(await de("test_trash")).toBe(1);
  });

  it("a falha em um titular não impede os outros, e não leva a mensagem", async () => {
    const b = await ambiente.pessoa();
    await excluir(a, "12 days");
    await excluir(b, "12 days");
    quebrarPara = a.titular;
    ambiente.diagnosticos.length = 0;

    await limpar();

    expect([await de("test_trash"), await de("test_trash", b)]).toEqual([1, 0]);
    expect(ambiente.diagnosticos).toContainEqual(
      expect.objectContaining({
        evento: "limpeza",
        nome: "lixeira",
        codigo: "indisponivel",
        falha: { tipo: "Error", sqlstate: null },
      }),
    );
    expect(JSON.stringify(ambiente.diagnosticos)).not.toContain("MARCADOR");
  });
});

describe("o papel do executor", () => {
  it("é assumido só dentro da transação, com limite de espera", async () => {
    const dentro = await ambiente.banco.comoExecutor(
      async (banco) =>
        (
          await sql`SELECT current_user AS papel, current_setting('lock_timeout') AS espera,
                           current_setting('statement_timeout') AS comando`.execute(banco)
        ).rows,
    );
    expect(dentro).toEqual([{ papel: "app_worker", espera: "5s", comando: "30s" }]);
  });

  it.each([
    "SELECT receipt FROM operation_receipts",
    "SELECT digest FROM operation_receipts",
    "SELECT entity_id FROM change_log",
    "SELECT timezone FROM accounts",
    "SELECT * FROM test_notes",
    "SELECT * FROM used_identifiers",
    "UPDATE operation_receipts SET receipt = '{}'",
    "UPDATE jobs SET owner_id = owner_id",
    "UPDATE jobs SET entity_id = entity_id",
    `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
     VALUES (gen_random_uuid(), gen_random_uuid(), 'x', 'x', gen_random_uuid(), now())`,
    "SELECT * FROM identity.session",
  ])("não alcança: %s", async (consulta) => {
    await expect(
      ambiente.banco.comoExecutor((banco) => sql.raw(consulta).execute(banco)),
    ).rejects.toMatchObject({ code: "42501" });
  });
});

it("controles privados vencidos são limpos sem apagar os recentes", async () => {
  const velho = ambiente.novoId();
  const recente = ambiente.novoId();
  await ambiente.banco.comoPessoa(a.titular, async (banco) => {
    for (const [recurso, idade] of [
      [velho, "3 days"],
      [recente, "1 hour"],
    ] as const) {
      await sql`INSERT INTO private_access_attempts (owner_id, scope, resource_id, channel, updated_at)
        VALUES (${a.titular}, 'sintetico', ${recurso}, 'senha', now() - ${idade}::interval)`.execute(
        banco,
      );
      const epoca = await sql<{
        epoch: string;
      }>`INSERT INTO private_access_epochs (owner_id, scope, resource_id, updated_at)
        VALUES (${a.titular}, 'sintetico', ${recurso}, now() - ${idade}::interval) RETURNING epoch`.execute(
        banco,
      );
      await sql`INSERT INTO private_access_passes (owner_id, scope, resource_id, generation, epoch, session_hash, pass_hash, expires_at)
        VALUES (${a.titular}, 'sintetico', ${recurso}, 1, ${epoca.rows[0]?.epoch}, ${"A".repeat(43)}, ${Buffer.alloc(32, recurso === velho ? 1 : 2)}, now() - ${idade}::interval)`.execute(
        banco,
      );
    }
  });
  await limpar();
  for (const tabela of [
    "private_access_attempts",
    "private_access_epochs",
    "private_access_passes",
  ]) {
    expect(
      await contar(ambiente, tabela, `owner_id = '${a.titular}' AND resource_id = '${velho}'`),
    ).toBe(0);
    expect(
      await contar(ambiente, tabela, `owner_id = '${a.titular}' AND resource_id = '${recente}'`),
    ).toBe(1);
  }
});

it("confirma lotes sucessivos da limpeza de chaves vencidas", async () => {
  await ambiente.comoAdmin(
    `INSERT INTO draft_keys (owner_id, browser_hash, key_bytes, trusted, expires_at)
     SELECT $1, lpad(i::text, 43, '0'), decode(repeat('01', 32), 'hex'), true,
            now() - interval '5 days' FROM generate_series(1, 1101) AS i`,
    [a.titular],
  );
  expect(await de("draft_keys")).toBe(1101);
  await limpar();
  expect(await de("draft_keys")).toBe(0);
});
