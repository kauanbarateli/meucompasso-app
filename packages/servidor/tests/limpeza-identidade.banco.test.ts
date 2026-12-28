/**
 * A limpeza de códigos, tokens e vínculos de autorização (ADR 0019). Os tokens são os que a
 * biblioteca emite; a idade fica na linha, pelo relógio do banco.
 */
import { createHash } from "node:crypto";
import { instante } from "@app/base/tempo";
import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { LIMITES } from "../lib/limites.ts";
import { abrirAnotacoes } from "./apoio.ts";
import { prepararAutorizacao } from "./autorizacao-apoio.ts";
import { executorDe } from "./fila-apoio.ts";

const ACESSO = 'identity."oauthAccessToken"';
const RENOVACAO = 'identity."oauthRefreshToken"';
const CODIGO = "identity.verification";
const VINCULO = "identity.authorization_code_grant";

const HORA = 60 * 60_000;
const DIA = 24 * HORA;
/** Do processo em relação ao banco: atrasado, certo e adiantado. */
const DESVIOS = [-10 * DIA, -HORA, -1, 0, 1, HORA, 10 * DIA];

let ambiente: Ambiente;
let c: Awaited<ReturnType<typeof prepararAutorizacao>>;

beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
beforeEach(async () => {
  await ambiente.comoAdmin(
    `DELETE FROM ${ACESSO}; DELETE FROM ${RENOVACAO}; DELETE FROM ${CODIGO}; DELETE FROM ${VINCULO}`,
  );
  ambiente.diagnosticos.length = 0;
  c = await prepararAutorizacao(ambiente);
});
afterAll(() => ambiente?.fechar());

const limpar = (desvio = 0) =>
  executorDe(ambiente, {
    relogio: { agora: () => instante(new Date(Date.now() + desvio).toISOString()) },
  }).limpar();

const contar = async (tabela: string, onde = "true") =>
  (
    await ambiente.comoAdmin<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${tabela} WHERE ${onde}`,
    )
  )[0]?.n;

const restantes = async () => ({
  acesso: await contar(ACESSO),
  renovacao: await contar(RENOVACAO),
  codigo: await contar(CODIGO),
  vinculo: await contar(VINCULO),
});

const envelhecer = (tabela: string, coluna: string, idade: string, onde = "true") =>
  ambiente.comoAdmin(`UPDATE ${tabela} SET "${coluna}" = now() - $1::interval WHERE ${onde}`, [
    idade,
  ]);
const vencer = (tabela: string, ha: string, onde?: string) =>
  envelhecer(tabela, "expiresAt", ha, onde);
const datarVinculo = (ha: string, onde?: string) => envelhecer(VINCULO, "created_at", ha, onde);

const resumo = (valor: string) => createHash("sha256").update(valor).digest("base64url");
const doCodigo = (vinculo: string) => `"authorizationCodeId" = '${vinculo}'`;

const pedirToken = (corpo: Record<string, string>) =>
  ambiente.identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: c.cliente, ...corpo }),
    }),
    ambiente.relogio.agora(),
  );
const renovar = (refresh: string) =>
  pedirToken({ grant_type: "refresh_token", refresh_token: refresh });

const consultar = async (acesso: string) =>
  (
    await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, {
        headers: { authorization: `Bearer ${acesso}` },
      }),
    )
  ).status;

interface Tokens {
  access_token: string;
  refresh_token: string;
}

/** Código trocado: o vínculo e os tokens. Sem `offline_access`, só o de acesso. */
async function familia(pessoa: Pessoa = c.a, escopo = "openid offline_access") {
  const codigo = (await c.obterCodigo(pessoa, escopo)).searchParams.get("code") ?? "";
  const troca = await c.trocar(codigo);
  expect(troca.status).toBe(200);
  return { vinculo: resumo(codigo), ...((await troca.json()) as Tokens) };
}

/** Uma família e um código ainda não trocado, tudo com o mesmo vencimento e a mesma idade. */
async function vencidos(ha: string) {
  await familia();
  await c.obterCodigo(c.b);
  for (const tabela of [ACESSO, RENOVACAO, CODIGO]) await vencer(tabela, ha);
  await datarVinculo(ha);
}

it("dentro do prazo e da folga nada sai, com o relógio atrasado, certo ou adiantado", async () => {
  await vencidos("23 hours");
  const antes = await restantes();
  expect(antes).toEqual({ acesso: 1, renovacao: 1, codigo: 1, vinculo: 2 });

  for (const desvio of DESVIOS) {
    await limpar(desvio);
    expect(await restantes(), `relógio em ${desvio} ms`).toEqual(antes);
  }
});

it.each([0, 10 * DIA])(
  "um dia depois do prazo saem token, código e vínculo sem token, com o processo em %i ms",
  async (desvio) => {
    await vencidos("25 hours");

    await limpar(desvio);

    expect(await restantes()).toEqual({ acesso: 0, renovacao: 0, codigo: 0, vinculo: 0 });
  },
);

it.each([ACESSO, RENOVACAO, CODIGO])(
  "o banco recusa apagar de %s antes do prazo, peça o que pedir",
  async (tabela) => {
    for (const pessoa of [c.a, c.b]) {
      await familia(pessoa);
      await c.obterCodigo(pessoa);
    }
    // Metade de cada tabela passou da folga; a outra, não.
    const dono = tabela === CODIGO ? "id" : `"userId"`;
    await vencer(tabela, "23 hours");
    await vencer(tabela, "25 hours", `${dono} = (SELECT ${dono} FROM ${tabela} LIMIT 1)`);

    await ambiente.banco.comoExecutor((banco) => sql.raw(`DELETE FROM ${tabela}`).execute(banco));

    expect(await contar(tabela)).toBe(1);
  },
);

it.each([
  `SELECT token FROM ${ACESSO}`,
  `SELECT "userId" FROM ${ACESSO}`,
  `SELECT token FROM ${RENOVACAO}`,
  `SELECT "userId" FROM ${RENOVACAO}`,
  `SELECT identifier FROM ${CODIGO}`,
  `SELECT value FROM ${CODIGO}`,
  `SELECT owner_id FROM ${VINCULO}`,
  'SELECT email FROM identity."user"',
  `UPDATE ${RENOVACAO} SET revoked = NULL`,
  `UPDATE ${VINCULO} SET created_at = now()`,
])("o executor não alcança: %s", async (consulta) => {
  await expect(
    ambiente.banco.comoExecutor((banco) => sql.raw(consulta).execute(banco)),
  ).rejects.toMatchObject({ code: "42501" });
});

it("o refresh já trocado fica até vencer e ainda derruba a família", async () => {
  const primeira = await familia();
  const troca = await renovar(primeira.refresh_token);
  expect(troca.status).toBe(200);
  const nova = (await troca.json()) as Tokens;
  await envelhecer(RENOVACAO, "revoked", "400 days", "revoked IS NOT NULL");

  await limpar();

  expect(await contar(RENOVACAO)).toBe(2);
  const depois = Date.now() + 61_000;
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(depois);
    expect((await renovar(primeira.refresh_token)).status).toBe(400);
    expect((await renovar(nova.refresh_token)).status).toBe(400);
  } finally {
    vi.useRealTimers();
  }
});

it("o pedido de aceite respondido sai um dia depois de vencer, e antes não", async () => {
  const respondidos = () => contar("identity.answered_consent");
  await familia();
  const antes = (await respondidos()) ?? 0;
  expect(antes).toBeGreaterThan(0);

  await limpar();
  expect(await respondidos()).toBe(antes);

  await ambiente.comoAdmin(
    "UPDATE identity.answered_consent SET expires_at = now() - interval '25 hours'",
  );
  await limpar();
  expect(await respondidos()).toBe(0);
});

it("a família renovada mantém o vínculo quando só o refresh novo ainda vale", async () => {
  const primeira = await familia();
  const troca = await renovar(primeira.refresh_token);
  expect(troca.status).toBe(200);
  const nova = (await troca.json()) as Tokens;
  // Passada uma hora não há acesso vivo: quem segura o vínculo é o refresh da renovação.
  await vencer(ACESSO, "25 hours");
  await vencer(RENOVACAO, "25 hours", `token = '${resumo(primeira.refresh_token)}'`);
  await datarVinculo("40 days");

  await limpar();

  expect(await restantes()).toEqual({ acesso: 0, renovacao: 1, codigo: 0, vinculo: 1 });
  const seguinte = await renovar(nova.refresh_token);
  expect(seguinte.status).toBe(200);
  expect(await consultar(((await seguinte.json()) as Tokens).access_token)).toBe(200);
});

/** Um vínculo preso só pelo acesso, um só pela renovação e um sem token nenhum. */
async function tresVinculos() {
  const soAcesso = await familia(c.a, "openid");
  const soRenovacao = await familia(c.a);
  await ambiente.comoAdmin(`DELETE FROM ${ACESSO} WHERE ${doCodigo(soRenovacao.vinculo)}`);
  const solto = await familia(c.b, "openid");
  await ambiente.comoAdmin(`DELETE FROM ${ACESSO} WHERE ${doCodigo(solto.vinculo)}`);
  await datarVinculo("40 days");
  return { soAcesso, soRenovacao, solto };
}

const vinculos = async () =>
  (await ambiente.comoAdmin<{ code_hash: string }>(`SELECT code_hash FROM ${VINCULO}`))
    .map((linha) => linha.code_hash)
    .sort();

it("o vínculo só sai quando nenhum token aponta para ele", async () => {
  const { soAcesso, soRenovacao } = await tresVinculos();

  await limpar();

  expect(await vinculos()).toEqual([soAcesso.vinculo, soRenovacao.vinculo].sort());
  expect(await consultar(soAcesso.access_token)).toBe(200);
  expect((await renovar(soRenovacao.refresh_token)).status).toBe(200);
});

it("o banco não deixa apagar o vínculo em uso, mesmo com o comando errado", async () => {
  const { soAcesso, soRenovacao } = await tresVinculos();
  const novo = await familia(c.b, "openid");
  await ambiente.comoAdmin(`DELETE FROM ${ACESSO} WHERE ${doCodigo(novo.vinculo)}`);
  await datarVinculo("23 hours", `code_hash = '${novo.vinculo}'`);

  await ambiente.banco.comoExecutor((banco) => sql.raw(`DELETE FROM ${VINCULO}`).execute(banco));

  expect(await vinculos()).toEqual([soAcesso.vinculo, soRenovacao.vinculo, novo.vinculo].sort());
});

it("o vínculo sem código e sem token espera um dia: a troca pode estar no meio", async () => {
  await c.obterCodigo(c.a);
  // A biblioteca consome o código antes de gravar os tokens.
  await ambiente.comoAdmin(`DELETE FROM ${CODIGO}`);
  await datarVinculo("23 hours");

  await limpar();
  expect(await contar(VINCULO)).toBe(1);

  await datarVinculo("25 hours");
  await limpar();
  expect(await contar(VINCULO)).toBe(0);
});

const daIdentidade = () =>
  ambiente.diagnosticos.filter(
    ({ evento, nome }) => evento === "limpeza" && nome?.startsWith("identity."),
  );

it("apaga em lotes, até acabar", async () => {
  const total = LIMITES.loteDaLimpeza * 2 + 500;
  await ambiente.comoAdmin(
    `INSERT INTO ${CODIGO} (identifier, value, "expiresAt")
     SELECT 'lote-' || n, 'sintetico', now() - interval '2 days' FROM generate_series(1, $1) n`,
    [total],
  );
  await ambiente.comoAdmin(`
    CREATE TABLE public.lotes (ordem serial, apagadas int);
    GRANT INSERT ON public.lotes TO app_worker;
    GRANT USAGE ON SEQUENCE public.lotes_ordem_seq TO app_worker;
    CREATE FUNCTION public.anotar_lote() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN INSERT INTO public.lotes (apagadas) SELECT count(*) FROM antigas; RETURN NULL; END $$;
    CREATE TRIGGER anotar_lote AFTER DELETE ON ${CODIGO}
      REFERENCING OLD TABLE AS antigas FOR EACH STATEMENT EXECUTE FUNCTION public.anotar_lote()
  `);
  try {
    await limpar();

    const lotes = await ambiente.comoAdmin("SELECT apagadas FROM public.lotes ORDER BY ordem");
    expect(lotes.map((linha) => linha.apagadas)).toEqual([
      LIMITES.loteDaLimpeza,
      LIMITES.loteDaLimpeza,
      500,
    ]);
    expect(await contar(CODIGO)).toBe(0);
    expect(daIdentidade()).toContainEqual(
      expect.objectContaining({ nome: "identity.verification", codigo: "ok", contagem: total }),
    );
  } finally {
    await ambiente.comoAdmin(
      `DROP TRIGGER anotar_lote ON ${CODIGO}; DROP FUNCTION public.anotar_lote(); DROP TABLE public.lotes`,
    );
  }
});

it("a falha em uma tabela não impede as outras, e o diagnóstico só conta", async () => {
  await familia(c.a, "openid");
  const outra = await familia(c.b);
  await ambiente.comoAdmin(`DELETE FROM ${ACESSO} WHERE ${doCodigo(outra.vinculo)}`);
  await c.obterCodigo(c.b);
  for (const tabela of [ACESSO, RENOVACAO, CODIGO]) await vencer(tabela, "2 days");
  await datarVinculo("2 days");
  await ambiente.comoAdmin(
    `CREATE FUNCTION public.quebrar() RETURNS trigger LANGUAGE plpgsql AS $$
     BEGIN RAISE EXCEPTION 'falha sintética' USING ERRCODE = '23514', DETAIL = 'MARCADOR'; END $$;
     CREATE TRIGGER quebrar BEFORE DELETE ON ${ACESSO} FOR EACH ROW EXECUTE FUNCTION public.quebrar()`,
  );
  try {
    await limpar();
  } finally {
    await ambiente.comoAdmin(`DROP TRIGGER quebrar ON ${ACESSO}; DROP FUNCTION public.quebrar()`);
  }

  // O acesso que ficou segura o próprio vínculo.
  expect(await restantes()).toEqual({ acesso: 1, renovacao: 0, codigo: 0, vinculo: 1 });
  const resumos = daIdentidade().map(({ nome, codigo, contagem, falha }) => ({
    nome,
    codigo,
    contagem,
    falha,
  }));
  expect(resumos).toEqual([
    {
      nome: "identity.oauthAccessToken",
      codigo: "indisponivel",
      contagem: 0,
      falha: { tipo: expect.any(String), sqlstate: "23514" },
    },
    { nome: "identity.oauthRefreshToken", codigo: "ok", contagem: 1 },
    { nome: "identity.deleted_account_tokens", codigo: "ok", contagem: 0 },
    { nome: "identity.answered_consent", codigo: "ok", contagem: 0 },
    { nome: "identity.registration_daily_slot", codigo: "ok", contagem: 0 },
    { nome: "identity.password_attempt", codigo: "ok", contagem: 0 },
    { nome: "identity.password_denial", codigo: "ok", contagem: 0 },
    { nome: "identity.used_challenge", codigo: "ok", contagem: 0 },
    { nome: "identity.recovery_rate_limit", codigo: "ok", contagem: 0 },
    { nome: "identity.email_confirmation", codigo: "ok", contagem: 0 },
    { nome: "identity.email_delivery_rate", codigo: "ok", contagem: 0 },
    { nome: "identity.unconfirmed_recovery", codigo: "ok", contagem: 0 },
    { nome: "identity.password_recovery", codigo: "ok", contagem: 0 },
    { nome: "identity.session", codigo: "ok", contagem: 0 },
    { nome: "identity.verification", codigo: "ok", contagem: 1 },
    { nome: "identity.authorization_code_grant", codigo: "ok", contagem: 2 },
    { nome: "identity.email_outbox", codigo: "ok", contagem: 0 },
    { nome: "identity.email_sent", codigo: "ok", contagem: 0 },
    { nome: "identity.email_suppression", codigo: "ok", contagem: 0 },
    { nome: "identity.registration_rate_limit", codigo: "ok", contagem: 0 },
    { nome: "identity.recovery_network_rate_limit", codigo: "ok", contagem: 0 },
    { nome: "identity.daily_network_key", codigo: "ok", contagem: 0 },
    { nome: "identity.separated_access.vencidas", codigo: "ok", contagem: 0 },
    { nome: "identity.user", codigo: "ok", contagem: 0 },
    { nome: "identity.oauthRefreshToken.copia", codigo: "ok", contagem: 0 },
  ]);
  expect(JSON.stringify(ambiente.diagnosticos)).not.toContain("MARCADOR");
});

it("limpa só janelas de cadastro já vencidas", async () => {
  await ambiente.comoAdmin(
    `INSERT INTO identity.registration_rate_limit (scope, subject_hash, window_end, attempts)
     VALUES ('network', $1, now() - interval '1 hour', 1),
            ('network', $2, now() + interval '1 hour', 1)`,
    ["a".repeat(43), "b".repeat(43)],
  );
  await limpar();
  const linhas = await ambiente.comoAdmin<{ subject_hash: string }>(
    "SELECT subject_hash FROM identity.registration_rate_limit ORDER BY subject_hash",
  );
  expect(linhas).toEqual([{ subject_hash: "b".repeat(43) }]);
});

it("limpa só contadores de recuperação que passaram da folga", async () => {
  await ambiente.comoAdmin(
    `INSERT INTO identity.recovery_rate_limit (subject_hash, accepted_at, attempts, allowed, expires_at)
     VALUES ($1, ARRAY[now()], 1, true, now() - interval '2 days'),
            ($2, ARRAY[now()], 1, true, now() + interval '1 hour')`,
    ["a".repeat(43), "b".repeat(43)],
  );
  await limpar();
  const linhas = await ambiente.comoAdmin<{ subject_hash: string }>(
    "SELECT subject_hash FROM identity.recovery_rate_limit ORDER BY subject_hash",
  );
  expect(linhas).toEqual([{ subject_hash: "b".repeat(43) }]);
});

it("limpa reservas de senha vencidas sem tocar as janelas ativas", async () => {
  const [velho, atual] = [crypto.randomUUID(), crypto.randomUUID()];
  await ambiente.comoAdmin(
    `INSERT INTO identity.password_attempt (id, account_hash, group_hash, created_at, outcome)
       VALUES ($1, repeat('u', 43), repeat('g', 43), clock_timestamp() - interval '16 minutes', 'failed'),
              ($2, repeat('v', 43), repeat('h', 43), clock_timestamp(), 'failed')`,
    [velho, atual],
  );
  await limpar();
  const linhas = await ambiente.comoAdmin<{ id: string }>(
    "SELECT id FROM identity.password_attempt WHERE id = ANY($1::uuid[])",
    [[velho, atual]],
  );
  expect(linhas).toEqual([{ id: atual }]);
});

it("preserva recuperação vencida enquanto há mensagem pendente e limpa após o cancelamento", async () => {
  const pessoa = await ambiente.pessoa();
  const mensagem = crypto.randomUUID();
  const token = "z".repeat(43);
  await ambiente.comoAdmin(
    `INSERT INTO identity.email_outbox (id, owner_id, kind, address_hash, sealed, next_attempt_at, expires_at)
       VALUES ($1, $2, 'recuperacao', repeat('h', 43), decode('00', 'hex'), now(), now() + interval '1 day')`,
    [mensagem, pessoa.titular],
  );
  await ambiente.comoAdmin(
    `INSERT INTO identity.password_recovery (token_hash, owner_id, expires_at, queued, email_queue_id)
       VALUES ($1, $2, now() - interval '2 days', true, $3)`,
    [token, pessoa.titular, mensagem],
  );
  await limpar();
  expect(
    await ambiente.comoAdmin(
      "SELECT token_hash FROM identity.password_recovery WHERE token_hash = $1",
      [token],
    ),
  ).toHaveLength(1);
  await ambiente.comoAdmin("DELETE FROM identity.email_outbox WHERE id = $1", [mensagem]);
  await limpar();
  expect(
    await ambiente.comoAdmin(
      "SELECT token_hash FROM identity.password_recovery WHERE token_hash = $1",
      [token],
    ),
  ).toHaveLength(0);
});

const acessoSemConta = async (nome: string) => {
  const email = `${nome}-${ambiente.novoId()}@exemplo.invalid`;
  const id = await ambiente.identidade.criarAcesso({ nome, email, senha: "senha-sintetica-local" });
  await ambiente.identidade.entrar({ email, senha: "senha-sintetica-local" });
  return id;
};
const idade = (id: string, ha: string) =>
  ambiente.comoAdmin(
    'UPDATE identity."user" SET "createdAt" = now() - $1::interval WHERE id = $2',
    [ha, id],
  );
const existe = (id: string) => contar('identity."user"', `id = '${id}'`);

it("apaga o acesso que não virou conta depois de um dia, com a senha e a sessão", async () => {
  const [novo, velho] = [await acessoSemConta("novo"), await acessoSemConta("velho")];
  await idade(novo, "23 hours");
  await idade(velho, "25 hours");
  await idade(c.a.titular, "90 days");

  await limpar(10 * DIA);

  expect([await existe(novo), await existe(velho), await existe(c.a.titular)]).toEqual([1, 0, 1]);
  for (const tabela of ['identity."account"', 'identity."session"'])
    expect(await contar(tabela, `"userId" = '${velho}'`), tabela).toBe(0);
});

it("confere de novo ao apagar: a conta que nasce no meio da limpeza segura o acesso", async () => {
  const titular = await acessoSemConta("no-meio");
  await idade(titular, "25 hours");
  const concluir = await ambiente.comoAdmin<{ id: number }>("SELECT 1 AS id");
  expect(concluir).toHaveLength(1);

  let liberar = () => {};
  const espera = new Promise<void>((pronto) => {
    liberar = pronto;
  });
  let segurou = () => {};
  const segurando = new Promise<void>((pronto) => {
    segurou = pronto;
  });
  // Quem cria a conta segura o acesso até gravar: a limpeza pula a linha.
  const criando = ambiente.banco.comoPessoa(titular, async (transacao) => {
    const { rows } = await sql<{ existe: boolean }>`SELECT hold_current_access() AS existe`.execute(
      transacao,
    );
    expect(rows[0]?.existe).toBe(true);
    segurou();
    await espera;
    await sql`INSERT INTO accounts (owner_id, timezone, created_at)
              VALUES (${titular}, 'UTC', now())`.execute(transacao);
  });
  await segurando;

  await limpar();
  expect(await existe(titular)).toBe(1);
  liberar();
  await criando;

  await limpar();
  expect(await existe(titular)).toBe(1);
});

it("o executor apaga sessões vencidas depois da folga e conserva as que ainda valem", async () => {
  const [vencida, naFolga, viva] = await Promise.all([
    ambiente.pessoa(),
    ambiente.pessoa(),
    ambiente.pessoa(),
  ]);
  const expirar = ({ titular }: Pessoa, horas: number) =>
    ambiente.comoAdmin(
      'UPDATE identity."session" SET "expiresAt" = now() - make_interval(hours => $2) WHERE "userId" = $1',
      [titular, horas],
    );
  await expirar(vencida, 25);
  await expirar(naFolga, 23);

  await limpar();

  const presentes = await ambiente.comoAdmin<{ titular: string }>(
    'SELECT "userId" AS titular FROM identity."session" WHERE "userId" = ANY($1::uuid[])',
    [[vencida.titular, naFolga.titular, viva.titular]],
  );
  expect(new Set(presentes.map(({ titular }) => titular))).toEqual(
    new Set([naFolga.titular, viva.titular]),
  );
});

it("marca apenas o prazo vencido de conta separada e conserva as contas", async () => {
  await ambiente.comoAdmin(
    `INSERT INTO identity.separated_access (user_id, separated_at, expires_at)
     VALUES ($1, now() - interval '31 days', now() - interval '1 day'),
            ($2, now(), now() + interval '30 days')`,
    [c.a.titular, c.b.titular],
  );
  await limpar();
  const marcas = await ambiente.comoAdmin<{ user_id: string; vencida: boolean }>(
    "SELECT user_id, expired_at IS NOT NULL AS vencida FROM identity.separated_access WHERE user_id = ANY($1::uuid[]) ORDER BY user_id",
    [[c.a.titular, c.b.titular]],
  );
  expect(marcas.find((marca) => marca.user_id === c.a.titular)?.vencida).toBe(true);
  expect(marcas.find((marca) => marca.user_id === c.b.titular)?.vencida).toBe(false);
  const contas = await ambiente.comoAdmin(
    "SELECT owner_id FROM accounts WHERE owner_id = ANY($1::uuid[])",
    [[c.a.titular, c.b.titular]],
  );
  expect(contas).toHaveLength(2);
});
