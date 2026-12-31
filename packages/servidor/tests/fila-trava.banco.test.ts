/** Um trabalho demorado não segura a pessoa: prepara sem trava e grava em pouco tempo. */
import { setTimeout as pausa } from "node:timers/promises";
import { sql } from "kysely";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Ambiente, Pessoa } from "../../testes/ambiente.ts";
import { EsperarAntes, type Trabalho } from "../modulo.ts";
import { abrirFila, contar, executorDe, portao, semear, situacao } from "./fila-apoio.ts";
import { moduloDaFila } from "./fila-de-teste.ts";

let ambiente: Ambiente;
let a: Pessoa;
let trabalho: Trabalho<string>;
const presos: (() => void)[] = [];

beforeAll(async () => {
  ambiente = await abrirFila([
    moduloDaFila("um", {
      permitido: async (...partes) => (await trabalho.permitido?.(...partes)) ?? true,
      preparar: async (alvo, ler) => (await trabalho.preparar?.(alvo, ler)) ?? "",
      gravar: (contexto, alvo, acoes, preparado) =>
        trabalho.gravar(contexto, alvo, acoes, preparado as string),
    }),
  ]);
});
beforeEach(async () => {
  await ambiente.comoAdmin("DELETE FROM jobs; DELETE FROM test_marks; DELETE FROM test_effects");
  a = await ambiente.pessoa();
  trabalho = { gravar: async (_contexto, _alvo, acoes) => comandar(acoes) };
});
afterEach(() => {
  for (const soltar of presos.splice(0)) soltar();
});
afterAll(() => ambiente?.fechar());

async function comandar(acoes: Parameters<Trabalho["gravar"]>[2], label = "do trabalho") {
  await acoes.comandar("criarEfeito", {
    entityId: crypto.randomUUID(),
    changes: { label: { next: label } },
  });
}

/** Um ponto em que o trabalho avisa que chegou e fica até ser solto. */
function parada() {
  const [chegou, solta] = [portao(), portao()];
  presos.push(solta.abrir);
  return {
    chegou: chegou.esperar,
    soltar: solta.abrir,
    async parar() {
      chegou.abrir();
      await solta.esperar;
    },
  };
}

async function pessoaGrava() {
  const inicio = performance.now();
  const { status } = await a.comando("criarEfeito", {
    changes: { label: { next: "da pessoa" } },
  });
  return { status, demora: performance.now() - inicio };
}

const rotulos = async () =>
  (await ambiente.comoAdmin("SELECT label FROM test_effects ORDER BY label")).map((l) => l.label);
const paradasNoBanco = () =>
  contar(
    ambiente,
    "pg_stat_activity",
    "datname = current_database() AND state = 'idle in transaction'",
  );

describe("na preparação", () => {
  it("o trabalho parado não segura transação nenhuma, e a pessoa grava", async () => {
    const ponto = parada();
    trabalho.preparar = async (_alvo, ler) => {
      const fuso = await ler(async (contexto) => contexto.fuso);
      await ponto.parar();
      return fuso;
    };
    trabalho.gravar = async (_contexto, _alvo, acoes, preparado) => comandar(acoes, preparado);
    const { id } = await semear(ambiente, a, "um");
    const passo = executorDe(ambiente).executar();
    await ponto.chegou;

    expect(await paradasNoBanco()).toBe(0);
    const { status, demora } = await pessoaGrava();
    expect(status).toBe(200);
    expect(demora).toBeLessThan(2_000);
    expect((await situacao(ambiente, id))?.status).toBe("running");

    ponto.soltar();
    await passo;
    expect(await rotulos()).toEqual(["America/Sao_Paulo", "da pessoa"]);
  });

  it.each([
    ["escrever", "INSERT INTO test_marks SELECT owner_id, owner_id FROM accounts"],
    ["travar uma linha", "SELECT last_change FROM change_counters FOR UPDATE"],
    ["voltar a escrever", "SET transaction_read_only = off"],
  ])("não dá para %s", async (_caso, comando) => {
    trabalho.preparar = async (_alvo, ler) => {
      await ler(async ({ banco }) => {
        await sql`SELECT 1`.execute(banco);
        await sql.raw(comando).execute(banco);
      });
      return "";
    };
    const { id } = await semear(ambiente, a, "um");

    await executorDe(ambiente).executar();

    const linha = await situacao(ambiente, id);
    expect(linha?.status).toBe("pending");
    expect(["25006", "25001"]).toContain(linha?.error_code);
    expect(await contar(ambiente, "test_marks")).toBe(0);
  });

  it("sem permissão, nem começa", async () => {
    let preparou = false;
    trabalho.permitido = async () => false;
    trabalho.preparar = async () => {
      preparou = true;
      return "";
    };
    const { id } = await semear(ambiente, a, "um");

    await executorDe(ambiente).executar();

    expect(preparou).toBe(false);
    expect((await situacao(ambiente, id))?.status).toBe("canceled");
  });

  it("a permissão retirada durante ela cancela sem gravar", async () => {
    let permitido = true;
    trabalho.permitido = async () => permitido;
    trabalho.preparar = async () => {
      permitido = false;
      return "";
    };
    const { id } = await semear(ambiente, a, "um");

    await executorDe(ambiente).executar();

    expect((await situacao(ambiente, id))?.status).toBe("canceled");
    expect(await rotulos()).toEqual([]);
  });

  it("a que passa do prazo da posse não grava; outro refaz", async () => {
    const ponto = parada();
    trabalho.preparar = async () => {
      await ponto.parar();
      return "";
    };
    const { id } = await semear(ambiente, a, "um");
    const passo = executorDe(ambiente).executar();
    await ponto.chegou;
    ambiente.relogio.avancar(5 * 60_000 + 1);
    ponto.soltar();
    await passo;
    expect(await rotulos()).toEqual([]);

    trabalho.preparar = async () => "";
    await executorDe(ambiente).executar();
    expect(await rotulos()).toEqual(["do trabalho"]);
    expect(await situacao(ambiente, id)).toMatchObject({ status: "done", attempts: 2 });
  });

  it("a espera pedida pelo provedor reagenda como na gravação", async () => {
    trabalho.preparar = async () => {
      throw new EsperarAntes(120);
    };
    const { id } = await semear(ambiente, a, "um");

    await executorDe(ambiente).executar();

    const linha = await situacao(ambiente, id);
    expect(linha).toMatchObject({ status: "pending", error_type: "EsperarAntes" });
    expect(linha?.run_at?.getTime()).toBe(Date.parse(ambiente.relogio.agora()) + 120_000);
  });
});

describe("na gravação", () => {
  it("parada mais de 3 s sem consulta, perde a conexão sem derrubar o serviço", async () => {
    const quedas: unknown[] = [];
    const anotar = (erro: unknown) => quedas.push(erro);
    // Só observa: conexão cortada sem quem a escute viraria exceção solta no processo.
    process.on("uncaughtExceptionMonitor", anotar);
    try {
      trabalho.gravar = async (_contexto, _alvo, acoes) => {
        await comandar(acoes);
        // Nenhum comando em curso: o banco corta a transação parada assim mesmo.
        await pausa(3_500);
      };
      const { id } = await semear(ambiente, a, "um");

      await executorDe(ambiente).executar();

      expect(quedas).toEqual([]);
      expect(await situacao(ambiente, id)).toMatchObject({
        status: "pending",
        attempts: 1,
        error_code: "25P04",
      });
      expect(await rotulos()).toEqual([]);
      expect(await contar(ambiente, "operation_receipts", `owner_id = '${a.titular}'`)).toBe(0);
      // O mesmo pool, que perdeu aquela conexão, atende a pessoa em seguida.
      expect((await pessoaGrava()).status).toBe(200);
      expect(await rotulos()).toEqual(["da pessoa"]);
    } finally {
      process.off("uncaughtExceptionMonitor", anotar);
    }
  });

  it("cortada por outro motivo, guarda o código desse motivo", async () => {
    const ponto = parada();
    trabalho.gravar = async (_contexto, _alvo, acoes) => {
      await comandar(acoes);
      await ponto.parar();
    };
    const { id } = await semear(ambiente, a, "um");
    const passo = executorDe(ambiente).executar();
    await ponto.chegou;
    await ambiente.comoAdmin(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
       WHERE datname = current_database() AND state = 'idle in transaction'`,
    );
    await pausa(100);
    ponto.soltar();
    await passo;

    expect(await situacao(ambiente, id)).toMatchObject({ status: "pending", error_code: "57P01" });
  });

  it.each([
    [
      "no banco",
      async ({ banco }: Parameters<Trabalho["gravar"]>[0], _solta: Promise<void>) => {
        await sql`SELECT pg_sleep(8)`.execute(banco);
      },
    ],
    ["fora do banco", async (_contexto: unknown, solta: Promise<void>) => solta],
  ])(
    "a demora %s, depois de um comando, é interrompida antes de a pessoa desistir",
    async (_caso, demorar) => {
      const [comandou, solta] = [portao(), portao()];
      presos.push(solta.abrir);
      trabalho.gravar = async (contexto, _alvo, acoes) => {
        await comandar(acoes);
        comandou.abrir();
        await demorar(contexto, solta.esperar);
      };
      const { id } = await semear(ambiente, a, "um");
      const passo = executorDe(ambiente).executar();
      await comandou.esperar;

      const { status, demora } = await pessoaGrava();
      solta.abrir();
      await passo;

      expect(status).toBe(200);
      expect(demora).toBeLessThan(5_000);
      // Nada do trabalho ficou, e ele tenta de novo mais tarde.
      expect(await rotulos()).toEqual(["da pessoa"]);
      expect(await situacao(ambiente, id)).toMatchObject({
        status: "pending",
        attempts: 1,
        error_code: "25P04",
      });
    },
  );
});

it("devolve sem gastar tentativa quando a cópia pausa após tomar o trabalho", async () => {
  const ponto = parada();
  trabalho.preparar = async () => {
    await ponto.parar();
    return "";
  };
  const { id } = await semear(ambiente, a, "um");
  const passo = executorDe(ambiente).executar();
  try {
    await ponto.chegou;
    await ambiente.comoAdmin(
      "UPDATE recovery.copy_control SET configured = true, protection_enabled = true",
    );
    await ambiente.comoAdmin(`INSERT INTO recovery.changes (schema_name, table_name, key, recorded_at)
      VALUES ('sintetico', 'pausa_fila', NULL, clock_timestamp() - interval '54 minutes')`);
    ponto.soltar();
    await passo;
    expect(await situacao(ambiente, id)).toMatchObject({ status: "pending", attempts: 0 });
    expect(await rotulos()).toEqual([]);
    await ambiente.comoAdmin(
      "DELETE FROM recovery.changes WHERE schema_name = 'sintetico' AND table_name = 'pausa_fila'",
    );
    trabalho.preparar = async () => "";
    await executorDe(ambiente).executar();
    expect(await situacao(ambiente, id)).toMatchObject({ status: "done", attempts: 1 });
  } finally {
    ponto.soltar();
    await ambiente.comoAdmin(
      "DELETE FROM recovery.changes WHERE schema_name = 'sintetico' AND table_name = 'pausa_fila'",
    );
    await ambiente.comoAdmin(
      "UPDATE recovery.copy_control SET configured = false, protection_enabled = false",
    );
    await passo.catch(() => {});
  }
});
