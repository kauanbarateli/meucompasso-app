/**
 * O cadastro que parou entre o acesso e a conta. A sessão dele só serve para aceitar os textos,
 * que criam a conta junto, ou para sair.
 */
import { randomBytes } from "node:crypto";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

/** O que o cadastro pede e o que a tela de aceite manda hoje. */
const ATUAIS = textosAtuais();
const NA_TELA = Object.fromEntries(
  Object.entries(ATUAIS).map(([documento, versao]) => [documento, String(versao)]),
);

let cookie = "";
vi.mock("next/headers", () => ({
  headers: async () => new Headers(cookie ? { cookie } : {}),
}));

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const quebrarOAceite = () =>
  ambiente.comoAdmin(
    "ALTER TABLE policy_acceptances ADD CONSTRAINT quebra CHECK (false) NOT VALID",
  );
const consertar = () => ambiente.comoAdmin("ALTER TABLE policy_acceptances DROP CONSTRAINT quebra");

const doEmail = async (email: string) => {
  const [linha] = await ambiente.comoAdmin<{ id: string; fuso: string | null; aceites: number }>(
    `SELECT u.id, a.timezone AS fuso,
            (SELECT count(*)::int FROM policy_acceptances p WHERE p.owner_id = u.id) AS aceites
       FROM identity."user" u LEFT JOIN accounts a ON a.owner_id = u.id WHERE u.email = $1`,
    [email],
  );
  return linha;
};

/** Cadastra com a gravação do aceite falhando, e entra depois com a mesma senha. */
async function cadastroPelaMetade() {
  const email = `${randomBytes(6).toString("hex")}@exemplo.invalid`;
  const senha = `correta-${randomBytes(6).toString("hex")}`;
  const { POST: criar } = await import("../app/api/conta/route.ts");
  const { POST: entrar } = await import("../app/api/entrar/route.ts");
  const pedido = (caminho: string, corpo: object) =>
    new Request(`${ORIGEM}${caminho}`, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(corpo),
    });
  await quebrarOAceite();
  try {
    const resposta = await criar(
      pedido("/api/conta", {
        nome: "Sintética",
        email,
        senha,
        fuso: "America/Manaus",
        aceite: ATUAIS,
      }),
    );
    expect(resposta.status).toBe(503);
  } finally {
    await consertar();
  }
  const resposta = await entrar(pedido("/api/entrar", { email, senha }));
  expect(resposta.status).toBe(200);
  const titular = (await doEmail(email))?.id as string;
  const sessao = resposta.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return { email, senha, titular, cookie: sessao };
}

const formulario = (caminho: string, pessoa: { cookie: string }, campos: Record<string, string>) =>
  new Request(`${ORIGEM}${caminho}`, {
    method: "POST",
    headers: {
      origin: ORIGEM,
      cookie: pessoa.cookie,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(campos),
  });
const marcado = (titular: string) => ({
  conta: titular,
  fuso: "America/Belem",
  ...NA_TELA,
  aceite: "on",
});

/** Pela rota do aplicativo, que é quem cobra o aceite. */
const consultar = async (pessoa: { cookie: string; titular: string }) => {
  const { GET } = await import("../app/api/v1/consultas/[nome]/route.ts");
  return GET(
    new Request(`${ORIGEM}/api/v1/consultas/tarefasDeHoje`, {
      headers: { cookie: pessoa.cookie, "x-app-account": pessoa.titular },
    }),
  );
};

describe("sessão sem conta", () => {
  it("não nasce conta nem aceite pela metade", async () => {
    const { email } = await cadastroPelaMetade();

    expect(await doEmail(email)).toMatchObject({ fuso: null, aceites: 0 });
  });

  it("repetir o cadastro completa a conta depois da recusa entre identidade e aceite", async () => {
    const pessoa = await cadastroPelaMetade();
    expect(await doEmail(pessoa.email)).toMatchObject({ fuso: null, aceites: 0 });
    const { POST: criar } = await import("../app/api/conta/route.ts");
    const resposta = await criar(
      new Request(`${ORIGEM}/api/conta`, {
        method: "POST",
        headers: { origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({
          nome: "Sintética",
          email: pessoa.email,
          senha: pessoa.senha,
          fuso: "America/Manaus",
          aceite: ATUAIS,
        }),
      }),
    );
    expect(resposta.status).toBe(200);
    expect(await doEmail(pessoa.email)).toMatchObject({
      id: pessoa.titular,
      fuso: "America/Manaus",
      aceites: 2,
    });
  });

  it("não lê nem grava, e a primeira pintura leva ao aceite", async () => {
    const pessoa = await cadastroPelaMetade();
    const { consultarNaPagina } = await import("../servidor/pagina.ts");
    const { POST: comandar } = await import("../app/api/v1/comandos/route.ts");

    expect(await consultarNaPagina("tarefasDeHoje", pessoa.cookie)).toEqual({
      situacao: "aceite_pendente",
    });
    const envelope = (await ambiente.pessoa()).envelope("criarTarefa", {
      changes: { title: { next: "x" }, description: { next: "" }, due_on: { next: null } },
    });
    const resposta = await comandar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: {
          origin: ORIGEM,
          "content-type": "application/json",
          cookie: pessoa.cookie,
          "x-app-account": pessoa.titular,
        },
        body: JSON.stringify(envelope),
      }),
    );
    expect([resposta.status, (await resposta.json()).error.code]).toEqual([403, "aceite_pendente"]);
  });

  it("a tela pede o fuso junto do aceite", async () => {
    const pessoa = await cadastroPelaMetade();
    cookie = pessoa.cookie;
    const { default: Pagina } = await import("../app/aceite/page.tsx");

    const tela = renderToStaticMarkup(await Pagina());

    expect(tela).toContain("Antes de continuar");
    expect(tela).toMatch(/<select[^>]*name="fuso"/);
    expect(tela).toContain(`name="conta" value="${pessoa.titular}"`);
  });

  it("aceitar grava conta e aceites juntos, e só então o resto abre", async () => {
    const pessoa = await cadastroPelaMetade();
    const { POST: aceitar } = await import("../app/api/aceite/route.ts");

    await quebrarOAceite();
    try {
      await expect(
        aceitar(formulario("/api/aceite", pessoa, marcado(pessoa.titular))),
      ).rejects.toThrow();
    } finally {
      await consertar();
    }
    expect(await doEmail(pessoa.email), "falhou o aceite, não sobra conta").toMatchObject({
      fuso: null,
      aceites: 0,
    });
    expect((await consultar(pessoa)).status).toBe(403);

    const resposta = await aceitar(formulario("/api/aceite", pessoa, marcado(pessoa.titular)));

    expect([resposta.status, resposta.headers.get("location")]).toEqual([303, "/"]);
    expect(await doEmail(pessoa.email)).toMatchObject({ fuso: "America/Belem", aceites: 2 });
    expect((await consultar(pessoa)).status).toBe(200);
  });

  it("sem marcar, ou com fuso que não existe, nada é gravado", async () => {
    const pessoa = await cadastroPelaMetade();
    const { POST: aceitar } = await import("../app/api/aceite/route.ts");
    const { aceite: _aceite, ...desmarcado } = marcado(pessoa.titular);

    for (const campos of [desmarcado, { ...marcado(pessoa.titular), fuso: "Marte/Base" }]) {
      const resposta = await aceitar(formulario("/api/aceite", pessoa, campos));
      expect(resposta.headers.get("location")).toMatch(/^\/aceite\?erro=/);
    }
    expect(await doEmail(pessoa.email)).toMatchObject({ fuso: null, aceites: 0 });
  });

  it("pode sair", async () => {
    const pessoa = await cadastroPelaMetade();
    const { POST: sair } = await import("../app/api/sair/route.ts");

    const resposta = await sair(formulario("/api/sair", pessoa, { conta: pessoa.titular }));

    expect(resposta.status).toBe(303);
    expect((await consultar(pessoa)).status).toBe(401);
  });
});
