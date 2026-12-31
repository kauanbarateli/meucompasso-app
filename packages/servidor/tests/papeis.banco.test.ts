import { getMigrations } from "better-auth/db/migration";
import { sql } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Ambiente, Pessoa } from "../../testes/ambiente.ts";
import { criarApi } from "../api.ts";
import { criarBanco } from "../banco.ts";
import { opcoesDeLogin } from "../identidade.ts";
import { abrirAnotacoes, novaAnotacao } from "./apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
afterAll(() => ambiente?.fechar());

// Sem pessoa nenhuma: estes falham pelo atributo do papel, não por o serviço se recusar.
describe("atributos dos papéis", () => {
  it.each(["app_service", "app_person", "app_worker", "app_secrets", "app_eraser"])(
    "%s não passa por cima das políticas",
    async (papel) => {
      const [linha] = await ambiente.comoAdmin(
        `SELECT EXISTS (SELECT 1 FROM pg_roles WHERE (rolsuper OR rolbypassrls OR rolcreaterole)
                        AND pg_has_role($1, oid, 'MEMBER')) AS poderoso,
              EXISTS (SELECT 1 FROM pg_class WHERE relowner = $1::regrole) AS dono_de_tabela`,
        [papel],
      );
      expect(linha).toEqual({ poderoso: false, dono_de_tabela: false });
    },
  );
});

describe("papéis do banco", () => {
  beforeEach(async () => {
    a = await ambiente.pessoa();
  });

  it("o pedido grava no papel da pessoa, por uma conexão do serviço", async () => {
    await ambiente.comoAdmin(`
      CREATE TABLE who (current_role_name text, session_role_name text);
      GRANT INSERT ON who TO app_person;
      CREATE FUNCTION record_who() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN INSERT INTO who VALUES (current_user, session_user); RETURN NEW; END $$;
      CREATE TRIGGER record_who AFTER INSERT ON test_notes FOR EACH ROW EXECUTE FUNCTION record_who();
    `);
    try {
      await a.comando("criarAnotacao", novaAnotacao("quem"));

      expect(await ambiente.comoAdmin("SELECT * FROM who")).toEqual([
        { current_role_name: "app_person", session_role_name: "app_service" },
      ]);
    } finally {
      await ambiente.comoAdmin("DROP TRIGGER record_who ON test_notes; DROP TABLE who");
    }
  });

  it("a consulta está sujeita às políticas do papel da pessoa", async () => {
    await a.comando("criarAnotacao", novaAnotacao("visível"));
    expect((await a.consulta("listaDeAnotacoes")).corpo.data.anotacoes).toEqual(["visível"]);

    // Uma política que só vale para o papel da pessoa: se outro lesse, ainda veria.
    await ambiente.comoAdmin(
      "CREATE POLICY ninguem ON test_notes AS RESTRICTIVE TO app_person USING (false)",
    );
    try {
      expect((await a.consulta("listaDeAnotacoes")).corpo.data.anotacoes).toEqual([]);
    } finally {
      await ambiente.comoAdmin("DROP POLICY ninguem ON test_notes");
    }
  });

  it.each(["app_migrator", "postgres"])(
    "recusa atender com a conexão de %s, que ignora as políticas",
    async (usuario) => {
      const banco = criarBanco(ambiente.configuracao(usuario));
      const api = criarApi({
        ...ambiente.fontes,
        banco,
        registrarFalhaDePapel: ambiente.fontes.registrar,
      });
      const antes = ambiente.diagnosticos.length;
      try {
        const resposta = await api.tratar(
          new Request("http://localhost:3000/api/v1/comandos", {
            method: "POST",
            headers: {
              ...a.cabecalhos,
              origin: "http://localhost:3000",
              "content-type": "application/json",
            },
            body: JSON.stringify(a.envelope("criarAnotacao", novaAnotacao("pelo dono"))),
          }),
        );

        expect(resposta.status).toBe(503);
        expect(ambiente.diagnosticos[antes]).toMatchObject({
          codigo: "indisponivel",
          falha: { tipo: "PapelRecusado", sqlstate: null },
        });
        expect(
          await ambiente.comoAdmin("SELECT 1 FROM test_notes WHERE owner_id = $1", [a.titular]),
        ).toEqual([]);
      } finally {
        await banco.fechar();
      }
    },
  );

  it("o papel do serviço, sozinho, não lê tabela de pessoa", async () => {
    await expect(ambiente.banco.conexoes.query("SELECT * FROM public.tasks")).rejects.toMatchObject(
      {
        code: "42501",
      },
    );
  });

  it("o papel da pessoa não alcança nenhuma tabela de identity", async () => {
    const tabelas = await ambiente.comoAdmin<{ nome: string }>(
      "SELECT tablename AS nome FROM pg_tables WHERE schemaname = 'identity' ORDER BY tablename",
    );
    expect(tabelas.length).toBeGreaterThan(4);
    for (const { nome } of tabelas) {
      const leitura = ambiente.banco.comoPessoa(a.titular, (banco) =>
        sql`SELECT * FROM identity.${sql.id(nome)}`.execute(banco),
      );
      await expect(leitura).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("papel e titular não passam de um pedido para o outro na mesma conexão", async () => {
    const banco = criarBanco({ ...ambiente.configuracao("app_service"), max: 1 });
    const sobra = async () =>
      (
        await banco.conexoes.query(
          "SELECT current_user AS papel, current_setting('app.owner_id', true) AS titular",
        )
      ).rows[0];
    try {
      await banco.comoPessoa(a.titular, async () => {});
      expect(await sobra()).toEqual({ papel: "app_service", titular: "" });

      await expect(
        banco.comoPessoa(a.titular, async () => {
          throw new Error("falha no meio");
        }),
      ).rejects.toThrow("falha no meio");
      expect(await sobra()).toEqual({ papel: "app_service", titular: "" });
    } finally {
      await banco.fechar();
    }
  });

  it("o esquema da identidade é o que a biblioteca de login espera", async () => {
    const conexoes = new pg.Pool({
      ...ambiente.configuracao("app_service"),
      options: "-c search_path=identity",
    });
    try {
      const opcoes = opcoesDeLogin({
        conexoes,
        segredo: "s".repeat(32),
        origem: "http://localhost:3000",
      });
      const { toBeCreated, toBeAdded } = await getMigrations({ ...opcoes, database: conexoes });

      expect({ toBeCreated, toBeAdded }).toEqual({ toBeCreated: [], toBeAdded: [] });
    } finally {
      await conexoes.end();
    }
  });
});
