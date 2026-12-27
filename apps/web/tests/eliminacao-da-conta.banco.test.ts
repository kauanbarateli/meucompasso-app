/**
 * A exclusão efetiva como trabalho retomável (LG-02, ADR 0070): a etapa gravada, a queda em
 * cada uma, o prazo das revogações e quem pode apagar o quê.
 */
import { simularRegistroDeExclusoes } from "@app/conectores/simulador-exclusoes";
import { aceitar } from "@app/conta/servidor";
import { criarEliminacao } from "@app/servidor/eliminacao";
import { agendar, definirServidor, type ModuloNoServidor } from "@app/servidor/modulo";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import exemploDeContaExcluida from "../../../contracts/autorizacao/v1/erro.conta_excluida.exemplo.json" with {
  type: "json",
};
import { transacaoDaExclusao } from "../../../packages/servidor/banco.ts";
import { mac } from "../../../packages/servidor/tests/aparelhos-apoio.ts";
import { textosAtuais } from "../legal/textos.ts";
import { CAPACIDADES_DOS_APLICATIVOS } from "../servidor/aplicativos.ts";
import { criarApiDaExclusao } from "../servidor/exclusao.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { linhasDe, semearConta, tabelasComTitular } from "./acesso-cruzado-apoio.ts";

const MINUTO = 60_000;
const DIA = 24 * 60 * MINUTO;

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    conta: CONTA,
    modulos: MODULOS,
    capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
  });
});
afterAll(() => ambiente?.fechar());
beforeEach(async () => {
  // Cada prova começa sem exclusão pendente de outra. Não basta esvaziar a fila: o pedido que
  // ficou na conta abre outra, e ela gasta a falha simulada e soma anotações.
  await ambiente.comoAdmin("DELETE FROM account_erasures");
  await ambiente.comoAdmin(
    "UPDATE accounts SET deletion_requested_at = NULL, deletion_due_at = NULL",
  );
  await ambiente.comoAdmin("DELETE FROM identity.separated_access");
});

function eliminacao(
  registro = simularRegistroDeExclusoes(),
  modulos: readonly ModuloNoServidor[] = MODULOS,
) {
  const codigos: string[] = [];
  const servico = criarEliminacao({
    ...ambiente.fontes,
    modulos,
    registrar: ({ nome, codigo }) => codigos.push(`${nome}:${codigo}`),
    registroDeExclusoes: registro,
  });
  return { ...servico, registro, codigos };
}

const pedirExclusao = (titular: string) =>
  ambiente.comoAdmin(
    `UPDATE accounts SET deletion_requested_at = $2, deletion_due_at = $2::timestamptz + interval '7 days'
     WHERE owner_id = $1`,
    [titular, ambiente.relogio.agora()],
  );

/** Separada há 31 dias, como a disputa de endereço a deixa. */
const separar = (titular: string) =>
  ambiente.comoAdmin(
    `INSERT INTO identity.separated_access (user_id, separated_at, expires_at)
     VALUES ($1, $2::timestamptz - interval '31 days', $2::timestamptz - interval '1 day')`,
    [titular, ambiente.relogio.agora()],
  );

const vencerOPrazo = () => ambiente.relogio.avancar(7 * DIA + MINUTO);

async function situacao(titular: string) {
  const [linha] = await ambiente.comoAdmin<{ conta: number; acesso: number; etapa: string | null }>(
    `SELECT (SELECT count(*)::int FROM accounts WHERE owner_id = $1) AS conta,
            (SELECT count(*)::int FROM identity."user" WHERE id = $1) AS acesso,
            (SELECT stage FROM account_erasures WHERE owner_id = $1) AS etapa`,
    [titular],
  );
  return linha;
}
const APAGADA = { conta: 0, acesso: 0, etapa: null };

const sonda = (parte: Partial<ModuloNoServidor> = {}): ModuloNoServidor =>
  definirServidor({
    id: "sonda-eliminacao",
    inventario: [],
    comandos: {},
    consultas: {},
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
    ...parte,
  });

async function comTarefa(pessoa: Pessoa) {
  const resposta = await pessoa.comando("criarTarefa", {
    entity_id: ambiente.novoId(),
    changes: {
      title: { next: "Tarefa sintética" },
      description: { next: "" },
      due_on: { next: null },
    },
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
}

it("exclui exemplares dos módulos pelo serviço sem tocar na outra conta", async () => {
  const compartilhado = ambiente;
  ambiente = await abrirAmbiente({
    conta: CONTA,
    modulos: MODULOS,
    capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
  });
  try {
    const a = await ambiente.pessoa();
    await aceitar(ambiente.banco, a.titular, textosAtuais());
    await semearConta(ambiente, a);
    const b = await ambiente.pessoa();
    await comTarefa(b);
    const tabelas = await tabelasComTitular(ambiente);
    const antesA = await linhasDe(ambiente, tabelas, a.titular);
    const antesB = await linhasDe(ambiente, tabelas, b.titular);
    expect(Object.values(antesA).filter((linhas) => linhas.length > 0).length).toBeGreaterThan(30);
    await pedirExclusao(a.titular);
    vencerOPrazo();
    const servico = eliminacao();
    await servico.executar();
    // A autorização externa pode ficar indisponível: após seu prazo, o serviço retoma.
    ambiente.relogio.avancar(8 * DIA);
    await servico.executar();
    await servico.executar();
    expect(await situacao(a.titular)).toEqual(APAGADA);
    const depoisA = await linhasDe(ambiente, tabelas, a.titular);
    for (const tabela of tabelas) expect(depoisA[tabela], tabela).toEqual([]);
    expect(await linhasDe(ambiente, tabelas, b.titular)).toEqual(antesB);
    expect(servico.registro.anotadas.map(({ exclusao }) => exclusao)).toEqual([
      { kind: "account", owner_id: a.titular },
    ]);
  } finally {
    try {
      await ambiente.fechar();
    } finally {
      ambiente = compartilhado;
    }
  }
}, 300_000);

it("nada acontece antes do prazo; depois, a conta sai, anotada fora do banco, e B fica", async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  await comTarefa(a);
  await comTarefa(b);
  await pedirExclusao(a.titular);
  const servico = eliminacao();

  await servico.executar();
  expect(await situacao(a.titular)).toEqual({ conta: 1, acesso: 1, etapa: null });
  expect(servico.registro.anotadas).toEqual([]);

  vencerOPrazo();
  await servico.executar();
  expect(await situacao(a.titular)).toEqual(APAGADA);
  expect(servico.registro.anotadas.map(({ exclusao }) => exclusao)).toEqual([
    { kind: "account", owner_id: a.titular },
  ]);
  expect(await situacao(b.titular)).toEqual({ conta: 1, acesso: 1, etapa: null });
  expect(
    await ambiente.comoAdmin("SELECT 1 AS n FROM tasks WHERE owner_id = $1", [b.titular]),
  ).toHaveLength(1);
});

it("sem onde anotar a exclusão, nenhuma abre e nada é apagado", async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  await pedirExclusao(a.titular);
  await separar(b.titular);
  vencerOPrazo();
  const sem = criarEliminacao({ ...ambiente.fontes, registrar: () => {} });
  await sem.executar();
  await expect(sem.excluirAgora(b.titular, "separacao")).rejects.toThrow("indisponível");
  for (const { titular } of [a, b])
    expect(await situacao(titular)).toEqual({ conta: 1, acesso: 1, etapa: null });
});

it("a conta separada há menos de trinta dias não sai, nem perde o acesso", async () => {
  const a = await ambiente.pessoa();
  const servico = eliminacao();
  await expect(servico.excluirAgora(a.titular, "separacao")).rejects.toThrow("trinta dias");
  await separar(a.titular);
  await ambiente.comoAdmin(
    "UPDATE identity.separated_access SET expires_at = $2::timestamptz + interval '1 day' WHERE user_id = $1",
    [a.titular, ambiente.relogio.agora()],
  );
  await expect(servico.excluirAgora(a.titular, "separacao")).rejects.toThrow("trinta dias");
  expect(await situacao(a.titular)).toEqual({ conta: 1, acesso: 1, etapa: null });
  expect(servico.registro.anotadas).toEqual([]);
});

it("o trabalho diário exclui a separada há trinta dias, sem ninguém pedir", async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  await separar(a.titular);
  const registro = simularRegistroDeExclusoes();
  await criarExecutor({ ...ambiente.fontes, registroDeExclusoes: registro }).limpar();
  expect(await situacao(a.titular)).toEqual(APAGADA);
  expect(await situacao(b.titular)).toEqual({ conta: 1, acesso: 1, etapa: null });
});

it("o registro fora do ar por oito dias não gasta o prazo das revogações", async () => {
  const a = await ambiente.pessoa();
  await pedirExclusao(a.titular);
  vencerOPrazo();
  const registro = simularRegistroDeExclusoes();
  registro.falhar();
  const servico = eliminacao(registro, [
    ...MODULOS,
    sonda({ revogacoes: { trabalhos: [], preparar: async () => false } }),
  ]);
  await servico.executar();
  ambiente.relogio.avancar(8 * DIA);
  await servico.executar();
  expect(servico.codigos).not.toContain("exclusao_revogacoes:revogacao_abandonada");
  expect(await situacao(a.titular)).toEqual({ conta: 1, acesso: 1, etapa: "revogacoes" });
});

describe("queda em cada etapa e retomada", () => {
  /** Um gatilho por comando falha mesmo sem linha para apagar. */
  async function quebrar(tabela: string) {
    await ambiente.comoAdmin(`
      CREATE OR REPLACE FUNCTION public.queda_sintetica() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'queda sintética'; END $$`);
    await ambiente.comoAdmin(
      `CREATE TRIGGER queda BEFORE DELETE ON ${tabela} FOR EACH STATEMENT
       EXECUTE FUNCTION public.queda_sintetica()`,
    );
    return () => ambiente.comoAdmin(`DROP TRIGGER queda ON ${tabela}`);
  }

  it.each([
    ["marcador", "marcador"],
    ["revogacoes", "revogacoes"],
    ["modulos", "modulos"],
    ["servico", "servico"],
    ["conta", "conta"],
    ["identidade", "conta"],
  ])("caindo em %s, a etapa fica gravada e a exclusão termina depois", async (queda, etapa) => {
    const a = await ambiente.pessoa();
    await comTarefa(a);
    await pedirExclusao(a.titular);
    vencerOPrazo();

    let cair = true;
    const registro = simularRegistroDeExclusoes();
    if (queda === "marcador") registro.falhar();
    const falhar = async () => {
      if (cair) throw new Error("queda sintética");
    };
    const modulos = [
      ...MODULOS,
      sonda({
        ...(queda === "revogacoes" && {
          revogacoes: {
            trabalhos: [],
            preparar: async () => {
              await falhar();
              return true;
            },
          },
        }),
        ...(queda === "modulos" && {
          dadosDaConta: { exportar: async () => ({}), excluirDoTitular: falhar },
        }),
      }),
    ];
    const consertar =
      queda === "servico"
        ? await quebrar("account_exports")
        : queda === "conta"
          ? await quebrar("accounts")
          : queda === "identidade"
            ? await quebrar('identity."user"')
            : undefined;
    const servico = eliminacao(registro, modulos);

    await servico.executar();
    expect(await situacao(a.titular)).toEqual({ conta: 1, acesso: 1, etapa });
    expect(servico.codigos).toContain(`exclusao_${etapa}:repetir`);

    cair = false;
    await consertar?.();
    ambiente.relogio.avancar(5 * MINUTO + 1000);
    await servico.executar();
    expect(await situacao(a.titular)).toEqual(APAGADA);
    expect(registro.anotadas).toHaveLength(1);
  });
});

it("depois de começada, a desistência não vale, mesmo dentro do mesmo instante", async () => {
  const a = await ambiente.pessoa();
  await separar(a.titular);
  const registro = simularRegistroDeExclusoes();
  registro.falhar();
  await eliminacao(registro).excluirAgora(a.titular, "separacao");
  expect(await situacao(a.titular)).toEqual({ conta: 1, acesso: 1, etapa: "marcador" });
  const tratar = criarApiDaExclusao({
    banco: ambiente.banco,
    identidade: ambiente.identidade,
    relogio: ambiente.relogio,
    origem: ORIGEM,
    aceite: ambiente.fontes,
    exclusaoDisponivel: true,
  });
  const resposta = await tratar(
    new Request(`${ORIGEM}/api/exclusao`, {
      method: "DELETE",
      headers: { ...a.cabecalhos, origin: ORIGEM },
    }),
  );
  expect(resposta.status).toBe(409);
});

it("a conta separada sai na hora, sem os sete dias", async () => {
  const a = await ambiente.pessoa();
  await separar(a.titular);
  const servico = eliminacao();
  await servico.excluirAgora(a.titular, "separacao");
  expect(await situacao(a.titular)).toEqual(APAGADA);
  expect(servico.registro.anotadas).toHaveLength(1);
});

it("revogação sem resposta espera sete dias e a exclusão termina assim mesmo", async () => {
  const a = await ambiente.pessoa();
  await pedirExclusao(a.titular);
  vencerOPrazo();
  const modulos = [
    ...MODULOS,
    sonda({ revogacoes: { trabalhos: [], preparar: async () => false } }),
  ];
  const servico = eliminacao(simularRegistroDeExclusoes(), modulos);

  await servico.executar();
  ambiente.relogio.avancar(7 * DIA - MINUTO);
  await servico.executar();
  expect(await situacao(a.titular)).toEqual({ conta: 1, acesso: 1, etapa: "revogacoes" });
  expect(servico.codigos).not.toContain("exclusao_revogacoes:revogacao_abandonada");

  ambiente.relogio.avancar(2 * MINUTO);
  await servico.executar();
  expect(await situacao(a.titular)).toEqual(APAGADA);
  expect(servico.codigos).toContain("exclusao_revogacoes:revogacao_abandonada");
});

it("duas execuções ao mesmo tempo não fazem a mesma conta duas vezes", async () => {
  const pessoas = [await ambiente.pessoa(), await ambiente.pessoa(), await ambiente.pessoa()];
  for (const { titular } of pessoas) await pedirExclusao(titular);
  vencerOPrazo();
  const registro = simularRegistroDeExclusoes();
  await Promise.all([eliminacao(registro).executar(), eliminacao(registro).executar()]);
  await eliminacao(registro).executar();
  for (const { titular } of pessoas) expect(await situacao(titular)).toEqual(APAGADA);
  expect(registro.anotadas.map(({ exclusao }) => exclusao.owner_id).sort()).toEqual(
    pessoas.map(({ titular }) => titular).sort(),
  );
});

it("excluir durante renovações acima do pool não deixa linha sem dono", async () => {
  const a = await ambiente.pessoa();
  const aplicativo = mac(ambiente);
  await separar(a.titular);
  const entradas = [];
  for (let i = 0; i < 12; i++) entradas.push(await aplicativo.entrar(a));
  const servico = eliminacao();
  // A renovação pode vencer a corrida ou perder para a chave estrangeira: as duas servem.
  await Promise.allSettled([
    ...entradas.map((entrada) => aplicativo.renovar(entrada.renovacao)),
    servico.excluirAgora(a.titular, "separacao"),
  ]);
  // Um impasse com uma renovação adia a última etapa; o passo seguinte a conclui.
  ambiente.relogio.avancar(5 * MINUTO + 1000);
  await servico.executar();
  expect(await situacao(a.titular)).toEqual(APAGADA);
  for (const tabela of ["oauthRefreshToken", "oauthAccessToken", "session", "account"]) {
    expect(
      await ambiente.comoAdmin(`SELECT 1 FROM identity."${tabela}" WHERE "userId" = $1`, [
        a.titular,
      ]),
    ).toEqual([]);
  }
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM identity.device WHERE owner_id = $1", [a.titular]),
  ).toEqual([]);
});

it("o app de uma conta excluída ouve conta_excluida, na API e na renovação", async () => {
  const a = await ambiente.pessoa();
  const aplicativo = mac(ambiente);
  const entrada = await aplicativo.entrar(a);
  await separar(a.titular);
  const servico = eliminacao();
  await servico.excluirAgora(a.titular, "separacao");

  expect(await aplicativo.consultar(entrada.acesso)).toBe(410);
  expect(await aplicativo.renovar(entrada.renovacao)).toMatchObject({
    status: 410,
    erro: exemploDeContaExcluida.error,
  });
  // Um código qualquer continua sendo só um código que não vale.
  expect(await aplicativo.renovar("x".repeat(43))).toMatchObject({
    status: 400,
    erro: "invalid_grant",
  });
  // Fica o resumo, sem a conta.
  expect(
    await ambiente.comoAdmin(
      "SELECT 1 FROM identity.deleted_account_tokens t WHERE t::text LIKE '%' || $1 || '%'",
      [a.titular],
    ),
  ).toEqual([]);
});

it("o papel da exclusão não alcança outra conta, e a pessoa continua sem apagar a dela", async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  await comTarefa(a);
  await comTarefa(b);
  const comTitular = await ambiente.comoAdmin<{ tabela: string; segura: boolean }>(`
    SELECT format('%I.%I', n.nspname, c.relname) AS tabela,
           c.relrowsecurity AND c.relforcerowsecurity AS segura
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute at ON at.attrelid = c.oid AND at.attname = 'owner_id' AND NOT at.attisdropped
     WHERE c.relkind IN ('r', 'p') AND n.nspname IN ('public', 'connection_private')
       AND has_table_privilege('app_eraser', c.oid, 'DELETE')`);
  expect(comTitular.length).toBeGreaterThan(30);
  expect(comTitular.filter(({ segura }) => !segura)).toEqual([]);

  const linhasDeB = () =>
    Promise.all(
      comTitular.map(async ({ tabela }) => ({
        tabela,
        linhas: await ambiente.comoAdmin(
          `SELECT t::text AS linha FROM ${tabela} t WHERE owner_id = $1 ORDER BY 1`,
          [b.titular],
        ),
      })),
    );
  const antes = await linhasDeB();
  await pedirExclusao(a.titular);
  await ambiente.comoAdmin(
    `INSERT INTO account_erasures (owner_id, reason, started_at, retry_at)
     VALUES ($1, 'pedido', now(), now())`,
    [a.titular],
  );
  // Sem filtro nenhum, cada comando alcança só o titular da transação. O DELETE fica gravado:
  // B é comparado depois de um apagamento de verdade, e não de um desfeito.
  const semLinhasDaExclusao = comTitular.filter(
    ({ tabela }) => !["public.accounts", "public.account_erasures"].includes(tabela),
  );
  let apagadas = 0;
  // Duas voltas: o que a referência segura na primeira sai na segunda.
  for (const { tabela } of [...semLinhasDaExclusao, ...semLinhasDaExclusao]) {
    await transacaoDaExclusao(ambiente.banco, a.titular, "app_eraser", async (banco) => {
      const { rows } = await sql<{ owner_id: string }>`
        SELECT DISTINCT owner_id FROM ${sql.table(tabela)}
      `.execute(banco);
      expect(
        rows.filter((linha) => linha.owner_id !== a.titular),
        tabela,
      ).toEqual([]);
      const feito = await sql`DELETE FROM ${sql.table(tabela)}`.execute(banco);
      apagadas += Number(feito.numAffectedRows ?? 0);
    }).catch((erro: { code?: string }) => {
      if (erro.code !== "23503") throw erro;
    });
  }
  expect(apagadas).toBeGreaterThan(0);
  expect(await ambiente.comoAdmin("SELECT 1 FROM tasks WHERE owner_id = $1", [a.titular])).toEqual(
    [],
  );
  expect(await linhasDeB()).toEqual(antes);

  await expect(
    ambiente.banco.comoPessoa(b.titular, (banco) =>
      sql`SELECT delete_current_account()`.execute(banco),
    ),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    transacaoDaExclusao(ambiente.banco, b.titular, "app_eraser", async () => {}),
  ).rejects.toThrow("A conta não está em exclusão.");
});

it("a visita conta a janela da tomada do começo, também no passo depois da exclusão", async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  const feitos: string[] = [];
  const agendarSonda = (contexto: Parameters<typeof agendar>[0], tipo: string) =>
    agendar(contexto, {
      id: ambiente.novoId(),
      modulo: "sonda-demorada",
      tipo,
      entidade: ambiente.novoId(),
    });
  const demorada = sonda({
    id: "sonda-demorada",
    trabalho: {
      async preparar({ tipo }) {
        // O primeiro passa da janela de tomada; o que ele agenda fica para a próxima visita.
        if (tipo === "primeiro") ambiente.relogio.avancar(80_000);
      },
      async gravar(contexto, { tipo }) {
        feitos.push(tipo);
        if (tipo === "primeiro") await agendarSonda(contexto, "segundo");
      },
    },
  });
  await pedirExclusao(a.titular);
  vencerOPrazo();
  await ambiente.banco.comoPessoa(b.titular, (banco) =>
    agendarSonda(
      { banco, titular: b.titular, fuso: "UTC" as never, agora: ambiente.relogio.agora() },
      "primeiro",
    ),
  );
  const executor = criarExecutor({
    ...ambiente.fontes,
    modulos: [...MODULOS, demorada],
    registroDeExclusoes: simularRegistroDeExclusoes(),
  });
  const visita = () =>
    executor.atender(
      new Request(`${ORIGEM}/api/trabalhos`, {
        method: "POST",
        headers: { authorization: "Bearer segredo-sintetico" },
      }),
      "segredo-sintetico",
    );

  expect((await visita()).status).toBe(204);
  expect(await situacao(a.titular)).toEqual(APAGADA);
  expect(feitos).toEqual(["primeiro"]);

  expect((await visita()).status).toBe(204);
  expect(feitos).toEqual(["primeiro", "segundo"]);
});
