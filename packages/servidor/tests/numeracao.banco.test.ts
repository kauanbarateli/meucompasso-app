import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ambiente, Pessoa } from "../../testes/ambiente.ts";
import { abrirAnotacoes, novaAnotacao } from "./apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
beforeEach(async () => {
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

/** O que um leitor com cursor enxerga depois de `cursor`. */
const ler = (pessoa: Pessoa, cursor: number) =>
  ambiente.banco.comoPessoa(pessoa.titular, async (banco) => {
    const linhas = await banco
      .selectFrom("change_log")
      .select("change_number")
      .where("owner_id", "=", pessoa.titular)
      .where("change_number", ">", cursor)
      .orderBy("change_number")
      .execute();
    return linhas.map((linha) => Number(linha.change_number));
  });

const esperando = async () =>
  (
    await ambiente.comoAdmin<{ total: number }>(
      `SELECT count(*)::int AS total FROM pg_stat_activity
     WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    )
  )[0]?.total;

describe("número de mudança", () => {
  it("quem grava depois só aparece depois de quem gravou antes", async () => {
    // Uma gravação antes: sem ela, criar a linha contadora já ordenaria as duas seguintes.
    await a.comando("criarAnotacao", novaAnotacao("antes"));
    // Segura a gravação seguinte depois de ela já ter o número, antes de confirmar.
    await ambiente.comoAdmin(`
      CREATE FUNCTION hold_first() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN IF NEW.change_number = 2 THEN PERFORM pg_advisory_xact_lock(42); END IF; RETURN NEW; END $$;
      CREATE TRIGGER hold_first AFTER INSERT ON change_log FOR EACH ROW EXECUTE FUNCTION hold_first();
    `);
    const trava = new pg.Client(ambiente.configuracao("postgres"));
    await trava.connect();
    try {
      await trava.query("SELECT pg_advisory_lock(42)");
      const primeira = a.comando("criarAnotacao", novaAnotacao("lenta"));
      await vi.waitFor(async () => expect(await esperando()).toBe(1));
      let segundaTerminou = false;
      const segunda = a.comando("criarAnotacao", novaAnotacao("rápida")).then((resposta) => {
        segundaTerminou = true;
        return resposta;
      });
      await vi.waitFor(async () => expect(await esperando()).toBe(2));

      expect(segundaTerminou).toBe(false);
      expect(await ler(a, 1)).toEqual([]);

      await trava.query("SELECT pg_advisory_unlock(42)");
      expect((await primeira).corpo.receipt.change_number).toBe(2);
      expect((await segunda).corpo.receipt.change_number).toBe(3);
      expect(await ler(a, 1)).toEqual([2, 3]);
    } finally {
      await trava.end();
      await ambiente.comoAdmin("DROP TRIGGER hold_first ON change_log; DROP FUNCTION hold_first");
    }
  });

  it("um leitor que acompanha gravações concorrentes não pula número nenhum", async () => {
    // Demora sorteada entre ter o número e confirmar: sem a trava, um número maior
    // apareceria antes de um menor, e o cursor do leitor passaria por cima.
    await ambiente.comoAdmin(`
      CREATE FUNCTION slow_commit() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN PERFORM pg_sleep(random() * 0.004); RETURN NEW; END $$;
      CREATE TRIGGER slow_commit AFTER INSERT ON change_log FOR EACH ROW EXECUTE FUNCTION slow_commit();
    `);
    const RODADAS = 10;
    const POR_RODADA = 30;
    const vistos: number[] = [];
    let cursor = 0;
    let gravando = true;
    let leituras = 0;
    const acompanhar = async () => {
      do {
        const novos = await ler(a, cursor);
        leituras++;
        vistos.push(...novos);
        cursor = novos.at(-1) ?? cursor;
      } while (gravando);
      vistos.push(...(await ler(a, cursor)));
    };
    const leitor = acompanhar();
    try {
      for (let rodada = 0; rodada < RODADAS; rodada++) {
        await Promise.all(
          Array.from({ length: POR_RODADA }, (_, i) =>
            a.comando("criarAnotacao", novaAnotacao(`${rodada}-${i}`)),
          ),
        );
      }
    } finally {
      gravando = false;
      await leitor;
      await ambiente.comoAdmin("DROP TRIGGER slow_commit ON change_log; DROP FUNCTION slow_commit");
    }

    expect(leituras).toBeGreaterThan(RODADAS);
    // Primeiro, o que importa: o leitor viu tudo o que foi gravado, na ordem.
    expect(vistos).toEqual(await ler(a, 0));
    expect(vistos).toEqual(Array.from({ length: RODADAS * POR_RODADA }, (_, i) => i + 1));
  }, 60_000);

  it("é contado por titular", async () => {
    const b = await ambiente.pessoa();
    await a.comando("criarAnotacao", novaAnotacao("de A"));

    expect(
      (await b.comando("criarAnotacao", novaAnotacao("de B"))).corpo.receipt.change_number,
    ).toBe(1);
  });
});

describe("mesma transação", () => {
  it("grava um trabalho para quem acompanha o tipo, só com tipo e identificador", async () => {
    const { corpo } = await a.comando("criarAnotacao", novaAnotacao("com trabalho"));

    expect(
      await ambiente.comoAdmin(
        "SELECT kind, entity_type, entity_id, status FROM jobs WHERE owner_id = $1",
        [a.titular],
      ),
    ).toEqual([
      {
        kind: "interessado",
        entity_type: "anotacao",
        entity_id: corpo.receipt.entity_id,
        status: "pending",
      },
    ]);
  });

  it("sem o trabalho, não fica registro, número nem recibo", async () => {
    await ambiente.comoAdmin(`
      CREATE FUNCTION refuse_job() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'sem fila'; END $$;
      CREATE TRIGGER refuse_job BEFORE INSERT ON jobs FOR EACH ROW EXECUTE FUNCTION refuse_job();
    `);
    const envelope = a.envelope("criarAnotacao", novaAnotacao("tudo ou nada"));
    try {
      const resposta = await a.enviar(envelope);

      expect(resposta.status).toBe(503);
      expect(resposta.corpo.error.code).toBe("indisponivel");
      const [linha] = await ambiente.comoAdmin(
        `SELECT (SELECT count(*)::int FROM test_notes WHERE owner_id = $1) AS registros,
                (SELECT count(*)::int FROM operation_receipts WHERE owner_id = $1) AS recibos,
                (SELECT count(*)::int FROM change_log WHERE owner_id = $1) AS mudancas`,
        [a.titular],
      );
      expect(linha).toEqual({ registros: 0, recibos: 0, mudancas: 0 });
    } finally {
      await ambiente.comoAdmin("DROP TRIGGER refuse_job ON jobs; DROP FUNCTION refuse_job");
    }
    // Sem recibo, nada aconteceu: o mesmo comando vale de novo, sem buraco na numeração.
    expect((await a.enviar(envelope)).corpo.receipt).toMatchObject({
      result: "applied",
      change_number: 1,
    });
  });
});
