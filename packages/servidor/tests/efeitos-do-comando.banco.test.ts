/**
 * ADR 0138: o que a gravação muda e só se sabe depois dela entra no diário, nos identificadores
 * usados e na fila, na mesma transação e sem repetir no reenvio. Um módulo que só existe aqui:
 * a edição da anotação cria, muda ou exclui rascunhos, e o rótulo enviado diz o quê.
 */
import { sql } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { LIMITES } from "../lib/limites.ts";
import {
  type ComandoComImpedimento,
  type Contexto,
  definirServidor,
  type EfeitoDaGravacao,
} from "../modulo.ts";
import { anotacoes, contaDeTeste, novaAnotacao } from "./apoio.ts";

const editar = anotacoes.comandos.editarAnotacao;

/** O que a gravação fez, para a opção do comando contar depois dela. */
const feitos = new WeakMap<Contexto, EfeitoDaGravacao[]>();
/** O dono que o módulo tenta usar ou declarar no lugar do titular. */
let alheio = "";

async function mexer(contexto: Contexto, pedido: string) {
  const { banco, titular } = contexto;
  const [acao = "", numero = "0"] = pedido.split(":");
  const quantos = Number(numero);
  const efeitos: EfeitoDaGravacao[] = [];
  const anotar = (
    linhas: readonly { owner_id: string; id: string; version: number }[],
    mudanca: EfeitoDaGravacao["mudanca"],
  ) => {
    for (const linha of linhas) {
      efeitos.push({
        tipo: "rascunho",
        id: linha.id as EfeitoDaGravacao["id"],
        versao: linha.version,
        titular: linha.owner_id,
        mudanca,
      });
    }
  };
  if (acao === "criar" || acao === "declarar") {
    const { rows } = await sql<{ owner_id: string; id: string; version: number }>`
      INSERT INTO test_drafts (owner_id, id, version, label, changed_at, changed_channel)
      SELECT ${titular}::uuid, gen_random_uuid(), 1, 'efeito', ${contexto.agora}::timestamptz, 'web'
      FROM generate_series(1, ${quantos})
      RETURNING owner_id, id, version
    `.execute(banco);
    anotar(acao === "declarar" ? rows.map((r) => ({ ...r, owner_id: alheio })) : rows, "criacao");
  }
  if (acao === "trocar") {
    // Um muda, um sai e um nasce.
    const { rows: existentes } = await sql<{ id: string }>`
      SELECT id FROM test_drafts WHERE owner_id = ${titular} ORDER BY id LIMIT 2
    `.execute(banco);
    const [muda, sai] = existentes;
    const { rows: mudados } = await sql<{ owner_id: string; id: string; version: number }>`
      UPDATE test_drafts SET version = version + 1, label = 'mudado'
      WHERE owner_id = ${titular} AND id = ${muda?.id} RETURNING owner_id, id, version
    `.execute(banco);
    anotar(mudados, "alteracao");
    const { rows: saidos } = await sql<{ owner_id: string; id: string; version: number }>`
      DELETE FROM test_drafts WHERE owner_id = ${titular} AND id = ${sai?.id}
      RETURNING owner_id, id, version + 1 AS version
    `.execute(banco);
    anotar(saidos, "exclusao");
    await mexer(contexto, "criar:1");
    efeitos.push(...(feitos.get(contexto) ?? []));
  }
  if (acao === "invadir") {
    await sql`
      INSERT INTO test_drafts (owner_id, id, version, label, changed_at, changed_channel)
      VALUES (${alheio}::uuid, gen_random_uuid(), 1, 'intruso', ${contexto.agora}::timestamptz, 'web')
    `.execute(banco);
  }
  feitos.set(contexto, efeitos);
}

const espalhar: ComandoComImpedimento = {
  ...editar,
  entidade: {
    ...editar.entidade,
    async atualizar(...[contexto, id, alteracao]: Parameters<typeof editar.entidade.atualizar>) {
      await editar.entidade.atualizar(contexto, id, alteracao);
      await mexer(contexto, String(alteracao.campos.label ?? ""));
    },
  },
  efeitosDepoisDeGravar: async (contexto) => feitos.get(contexto) ?? [],
};

const modulo = definirServidor({
  ...anotacoes,
  comandos: { ...anotacoes.comandos, espalhar },
});
const interessado = definirServidor({
  id: "interessado",
  comandos: {},
  consultas: {},
  acompanha: ["rascunho"],
  inventario: [],
  dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
});
const rascunhos = definirServidor({
  id: "rascunhos",
  comandos: {},
  consultas: {
    listaDeRascunhos: {
      capacidade: "anotacoes.ler",
      entrada: z.object({}),
      carregar: async () => [],
      montar: () => ({}),
    },
  },
  copia: [{ tipo: "rascunho", consulta: "listaDeRascunhos", vista: "test_drafts_na_copia" }],
  inventario: [],
  dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
});

const tabela = (nome: string) => `
  CREATE TABLE ${nome} (
    owner_id uuid NOT NULL, id uuid NOT NULL, version integer NOT NULL, label text NOT NULL,
    secret text NOT NULL DEFAULT '', changed_at timestamptz NOT NULL,
    changed_channel text NOT NULL, PRIMARY KEY (owner_id, id)
  );
  ALTER TABLE ${nome} ENABLE ROW LEVEL SECURITY;
  CREATE POLICY titular ON ${nome} TO app_person
    USING (owner_id = (SELECT current_owner_id()))
    WITH CHECK (owner_id = (SELECT current_owner_id()));
  GRANT SELECT, INSERT, UPDATE, DELETE ON ${nome} TO app_person;
`;

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [modulo, interessado, rascunhos],
    conta: contaDeTeste,
  });
  await ambiente.comoAdmin(
    `${tabela("test_notes")}${tabela("test_drafts")}
     CREATE VIEW test_drafts_na_copia WITH (security_invoker) AS
       SELECT owner_id, id, version, jsonb_build_object('label', label) AS fields FROM test_drafts;
     GRANT SELECT ON test_drafts_na_copia TO app_person;`,
  );
});
beforeEach(async () => {
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

/** Uma anotação nova e o envelope que a edita com o que o teste pede. */
async function preparar(pessoa: Pessoa, pedido: string) {
  const id = ambiente.novoId();
  await pessoa.comando("criarAnotacao", { entity_id: id, ...novaAnotacao("antes") });
  return pessoa.envelope("espalhar", {
    entity_id: id,
    observed_version: 1,
    changes: { label: { seen: "antes", next: pedido } },
  });
}

const diario = async (pessoa: Pessoa) =>
  (
    await ambiente.comoAdmin<{ n: string; tipo: string; versao: number; id: string }>(
      `SELECT change_number AS n, entity_type AS tipo, entity_version AS versao, entity_id AS id
       FROM change_log WHERE owner_id = $1 ORDER BY change_number`,
      [pessoa.titular],
    )
  ).map((linha) => ({ ...linha, n: Number(linha.n) }));

/** Tudo o que um comando deixaria para trás: serve para provar que nada ficou. */
const rastro = async (pessoa: Pessoa) => {
  const [linha] = await ambiente.comoAdmin(
    `SELECT
       (SELECT string_agg(label, ',' ORDER BY id) FROM test_notes WHERE owner_id = $1) AS rotulos,
       (SELECT count(*)::int FROM test_drafts WHERE owner_id = $1) AS rascunhos,
       (SELECT count(*)::int FROM change_log WHERE owner_id = $1) AS diario,
       (SELECT last_change::int FROM change_counters WHERE owner_id = $1) AS contador,
       (SELECT count(*)::int FROM used_identifiers WHERE owner_id = $1) AS usados,
       (SELECT count(*)::int FROM jobs WHERE owner_id = $1) AS trabalhos,
       (SELECT count(*)::int FROM operation_receipts WHERE owner_id = $1) AS recibos`,
    [pessoa.titular],
  );
  return linha;
};

describe("efeitos depois da gravação", () => {
  it("criação, mudança e exclusão entram no diário, nos usados e na fila, sem repetir", async () => {
    const criacao = await preparar(a, "criar:2");
    const primeira = await a.enviar(criacao);
    expect(primeira.corpo.receipt).toMatchObject({ result: "applied", change_number: 2 });
    expect((await diario(a)).map(({ n, tipo, versao }) => [n, tipo, versao])).toEqual([
      [1, "anotacao", 1],
      [2, "anotacao", 2],
      [3, "rascunho", 1],
      [4, "rascunho", 1],
    ]);

    // O reenvio devolve o mesmo recibo e não grava nada de novo.
    const antes = await rastro(a);
    expect((await a.enviar(criacao)).corpo.receipt).toEqual(primeira.corpo.receipt);
    expect(await rastro(a)).toEqual(antes);
    expect(antes).toMatchObject({ rascunhos: 2, usados: 3, trabalhos: 2, contador: 4 });

    const troca = await a.enviar(
      a.envelope("espalhar", {
        entity_id: criacao.entity_id,
        observed_version: 2,
        changes: { label: { seen: "criar:2", next: "trocar:1" } },
      }),
    );
    expect(troca.corpo.receipt).toMatchObject({ result: "applied", change_number: 5 });
    expect((await diario(a)).slice(4).map(({ n, tipo, versao }) => [n, tipo, versao])).toEqual([
      [5, "anotacao", 3],
      [6, "rascunho", 2],
      [7, "rascunho", 2],
      [8, "rascunho", 1],
    ]);
    // Só o que nasceu passa a usado; quem acompanha é avisado dos três.
    expect(await rastro(a)).toMatchObject({ usados: 4, trabalhos: 5, contador: 8 });
  });

  it("falha no meio desfaz tudo, inclusive diário e identificadores, e depois aplica uma vez", async () => {
    const pedido = await preparar(a, "criar:3");
    const antes = await rastro(a);
    // A fila é o último passo: quando ela falha, diário e identificadores já foram escritos.
    await ambiente.comoAdmin(`
      CREATE FUNCTION falhar() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'falha sintética'; END $$;
      CREATE TRIGGER falhar BEFORE INSERT ON jobs FOR EACH ROW EXECUTE FUNCTION falhar();
    `);
    try {
      expect((await a.enviar(pedido)).status).toBeGreaterThanOrEqual(500);
      expect(await rastro(a)).toEqual(antes);
    } finally {
      await ambiente.comoAdmin("DROP TRIGGER falhar ON jobs; DROP FUNCTION falhar");
    }
    expect((await a.enviar(pedido)).corpo.receipt).toMatchObject({ result: "applied" });
    expect(await rastro(a)).toMatchObject({ rascunhos: 3, diario: 5, contador: 5, usados: 4 });
  });

  it("linha de outra pessoa: o banco não deixa escrever e o serviço não aceita declarar", async () => {
    const b = await ambiente.pessoa();
    await preparar(b, "antes");
    alheio = b.titular;
    const deB = await rastro(b);
    // A política por linha recusa a escrita; o serviço recusa o dono declarado.
    for (const [pedido, codigo] of [
      ["invadir:1", "indisponivel"],
      ["declarar:2", "sem_permissao"],
    ] as const) {
      const envelope = await preparar(a, pedido);
      const antes = await rastro(a);
      expect((await a.enviar(envelope)).corpo.error.code).toBe(codigo);
      expect(await rastro(a)).toEqual(antes);
    }
    expect(await rastro(b)).toEqual(deB);
    // E o que uma conta grava não aparece no diário da outra.
    await a.enviar(await preparar(a, "criar:2"));
    expect(await rastro(b)).toEqual(deB);
  });

  it("acima do teto recusa com clareza e nada fica; no teto, grava", {
    timeout: 60_000,
  }, async () => {
    const demais = await preparar(a, `criar:${LIMITES.efeitosPorComando + 1}`);
    const antes = await rastro(a);
    const recusa = await a.enviar(demais);
    expect(recusa.status).toBe(400);
    expect(recusa.corpo.error.message).toContain("mais de 10.000 registros");
    expect(await rastro(a)).toEqual(antes);

    const inicio = performance.now();
    const noTeto = await a.enviar(
      a.envelope("espalhar", {
        entity_id: demais.entity_id,
        observed_version: 1,
        changes: { label: { seen: "antes", next: `criar:${LIMITES.efeitosPorComando}` } },
      }),
    );
    console.info(
      `${LIMITES.efeitosPorComando} efeitos: ${Math.round(performance.now() - inicio)} ms`,
    );
    expect(noTeto.corpo.receipt).toMatchObject({ result: "applied" });
    expect(await rastro(a)).toMatchObject({
      rascunhos: LIMITES.efeitosPorComando,
      contador: LIMITES.efeitosPorComando + 2,
    });
  });

  it("um comando concorrente só entra depois do bloco inteiro dos efeitos", async () => {
    const pedido = await preparar(a, "criar:3");
    // Segura o primeiro comando já numerado, antes de confirmar.
    await ambiente.comoAdmin(`
      CREATE FUNCTION segurar() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN IF NEW.entity_type = 'rascunho' THEN PERFORM pg_advisory_xact_lock(138); END IF; RETURN NEW; END $$;
      CREATE TRIGGER segurar AFTER INSERT ON change_log FOR EACH ROW EXECUTE FUNCTION segurar();
    `);
    const esperando = async () =>
      (
        await ambiente.comoAdmin<{ total: number }>(
          `SELECT count(*)::int AS total FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        )
      )[0]?.total;
    const trava = new pg.Client(ambiente.configuracao("postgres"));
    await trava.connect();
    try {
      await trava.query("SELECT pg_advisory_lock(138)");
      const comEfeitos = a.enviar(pedido);
      await vi.waitFor(async () => expect(await esperando()).toBe(1));
      const outro = a.comando("criarAnotacao", novaAnotacao("concorrente"));
      await vi.waitFor(async () => expect(await esperando()).toBe(2));
      expect((await diario(a)).map(({ n }) => n)).toEqual([1]);

      await trava.query("SELECT pg_advisory_unlock(138)");
      expect((await comEfeitos).corpo.receipt.change_number).toBe(2);
      expect((await outro).corpo.receipt.change_number).toBe(6);
      expect((await diario(a)).map(({ n, tipo }) => [n, tipo])).toEqual([
        [1, "anotacao"],
        [2, "anotacao"],
        [3, "rascunho"],
        [4, "rascunho"],
        [5, "rascunho"],
        [6, "anotacao"],
      ]);
    } finally {
      await trava.end();
      await ambiente.comoAdmin("DROP TRIGGER segurar ON change_log; DROP FUNCTION segurar");
    }
  });

  it.each([
    ["uma página", 20, 1],
    ["várias páginas", 1_200, 3],
  ])(
    "a cópia do aparelho recebe os efeitos em %s, sem pular número",
    async (_nome, total, minimo) => {
      const receber = async (cursor: string | null) => {
        const resposta = await ambiente.api.tratar(
          new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
            method: "POST",
            headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
            body: JSON.stringify({
              contract: "sync/v1",
              request_id: ambiente.novoId(),
              cursor,
              types: ["rascunho"],
            }),
          }),
        );
        return (await resposta.json()) as {
          status: string;
          cursor: string;
          has_more: boolean;
          changes: { entity_id: string; operation: string }[];
        };
      };
      const inicial = await receber(null);
      expect(inicial).toMatchObject({ status: "ok", changes: [], has_more: false });

      await a.enviar(await preparar(a, `criar:${total}`));
      const recebidos = new Set<string>();
      let pagina = await receber(inicial.cursor);
      let paginas = 0;
      for (;;) {
        // Um número pulado devolveria `cursor_expired` e o aparelho recomeçaria do zero.
        expect(pagina.status).toBe("ok");
        paginas += 1;
        for (const mudanca of pagina.changes) {
          expect(mudanca.operation).toBe("upsert");
          recebidos.add(mudanca.entity_id);
        }
        if (!pagina.has_more) break;
        pagina = await receber(pagina.cursor);
      }
      expect(recebidos.size).toBe(total);
      expect(paginas).toBeGreaterThanOrEqual(minimo);

      // A exclusão chega como exclusão.
      const [anotacao] = await ambiente.comoAdmin<{ id: string; version: number; label: string }>(
        "SELECT id, version, label FROM test_notes WHERE owner_id = $1",
        [a.titular],
      );
      await a.comando("espalhar", {
        entity_id: anotacao?.id,
        observed_version: anotacao?.version,
        changes: { label: { seen: anotacao?.label, next: "trocar:1" } },
      });
      const troca = await receber(pagina.cursor);
      expect(troca.changes.map(({ operation }) => operation).sort()).toEqual([
        "delete",
        "upsert",
        "upsert",
      ]);
    },
  );
});
