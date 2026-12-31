/**
 * A autorização de outros aplicativos com texto por aceitar: a tela não mostra nada da pessoa e
 * leva antes ao aceite; a troca de código e a renovação seguem, e o token só recebe a recusa.
 */
import { aceitar } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prepararAutorizacao } from "../../../packages/servidor/tests/autorizacao-apoio.ts";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let cookie = "";
vi.mock("next/headers", () => ({
  headers: async () => new Headers(cookie ? { cookie } : {}),
}));

let ambiente: Ambiente;
let c: Awaited<ReturnType<typeof prepararAutorizacao>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.spyOn(console, "log").mockImplementation(() => {});
});
beforeEach(async () => {
  c = await prepararAutorizacao(ambiente);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const rota = async () => import("../app/oauth/[...caminho]/route.ts");
const aceitarTextos = (pessoa: Pessoa) => aceitar(ambiente.banco, pessoa.titular, textosAtuais());
/** O que a tela de aceite manda hoje: a versão atual de cada texto. */
const NA_TELA = Object.fromEntries(
  Object.entries(textosAtuais()).map(([documento, versao]) => [documento, String(versao)]),
);
const retirarAceites = (pessoa: Pessoa) =>
  ambiente.comoAdmin("DELETE FROM policy_acceptances WHERE owner_id = $1", [pessoa.titular]);

/** O endereço da tela de autorização de um pedido desta pessoa. */
async function telaDoPedido(pessoa: Pessoa) {
  const resposta = await c.pedir(c.parametros(), pessoa);
  return new URL(resposta.headers.get("location") ?? "", ORIGEM);
}
const autorizados = (pessoa: Pessoa) =>
  ambiente.comoAdmin(
    `SELECT 1 FROM identity.approved_client_capability WHERE owner_id = $1
     UNION ALL SELECT 1 FROM identity.authorization_code_grant WHERE owner_id = $1`,
    [pessoa.titular],
  );

describe("a tela de autorização", () => {
  it.each(["GET", "POST"] as const)(
    "%s com aceite pendente leva ao aceite, sem mostrar nem gravar nada",
    async (metodo) => {
      const { [metodo]: tratar } = await rota();
      const tela = await telaDoPedido(c.a);

      const resposta = await tratar(
        new Request(tela, {
          method: metodo,
          headers: { cookie: c.a.cookie, origin: ORIGEM },
          ...(metodo === "POST" && { body: new URLSearchParams({ aceitar: "sim" }) }),
        }),
      );

      expect(resposta.status).toBe(303);
      const destino = new URL(resposta.headers.get("location") ?? "", ORIGEM);
      expect(destino.pathname).toBe("/aceite");
      expect(destino.searchParams.get("voltar")).toBe(`${tela.pathname}${tela.search}`);
      expect(await resposta.text()).toBe("");
      expect(await autorizados(c.a)).toEqual([]);
    },
  );

  it("depois de aceitar, volta ao mesmo pedido", async () => {
    const { GET } = await rota();
    const { POST } = await import("../app/api/aceite/route.ts");
    const { default: Pagina } = await import("../app/aceite/page.tsx");
    const tela = await telaDoPedido(c.a);
    const voltar = `${tela.pathname}${tela.search}`;
    cookie = c.a.cookie;
    const formulario = (await Pagina({ searchParams: Promise.resolve({ voltar }) })) as {
      props: { voltar?: string };
    };
    expect(formulario.props.voltar).toBe(voltar);

    const enviar = (campos: Record<string, string>) =>
      POST(
        new Request(`${ORIGEM}/api/aceite`, {
          method: "POST",
          headers: { origin: ORIGEM, cookie: c.a.cookie },
          body: new URLSearchParams({
            conta: c.a.titular,
            ...NA_TELA,
            voltar,
            ...campos,
          }),
        }),
      );
    // Errou a marca: o pedido não se perde.
    const sem = new URL((await enviar({})).headers.get("location") ?? "", ORIGEM);
    expect(sem.searchParams.get("voltar")).toBe(voltar);
    const resposta = await enviar({ aceite: "on" });

    expect(resposta.headers.get("location")).toBe(voltar);
    const exibida = await GET(new Request(tela, { headers: { cookie: c.a.cookie } }));
    expect(exibida.status).toBe(200);
    expect(await exibida.text()).toContain("Autorizar cliente");
  });

  it.each(["https://fora.exemplo.invalid/", "//fora.exemplo.invalid", "/oauth/aceite/../x"])(
    "não volta para %s",
    async (voltar) => {
      const { POST } = await import("../app/api/aceite/route.ts");

      const resposta = await POST(
        new Request(`${ORIGEM}/api/aceite`, {
          method: "POST",
          headers: { origin: ORIGEM, cookie: c.a.cookie },
          body: new URLSearchParams({
            conta: c.a.titular,
            ...NA_TELA,
            aceite: "on",
            voltar,
          }),
        }),
      );

      expect(resposta.headers.get("location")).toBe("/");
    },
  );
});

it("troca e renovação seguem com aceite pendente, e o token só recebe a recusa", async () => {
  const { POST } = await rota();
  await ambiente.comoAdmin(
    "UPDATE identity.client_capability SET capability = 'tarefas.ler' WHERE owner_id = $1",
    [c.a.titular],
  );
  await aceitarTextos(c.a);
  const codigo = (await c.obterCodigo(c.a, "openid offline_access")).searchParams.get("code") ?? "";
  // O texto mudou entre autorizar e trocar.
  await retirarAceites(c.a);

  const pedirToken = (campos: Record<string, string>) =>
    POST(
      new Request(`${ORIGEM}/oauth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: c.cliente, ...campos }),
      }),
    );
  const consultar = async (acesso: string) => {
    const { GET } = await import("../app/api/v1/consultas/[nome]/route.ts");
    const resposta = await GET(
      new Request(`${ORIGEM}/api/v1/consultas/tarefasDeHoje`, {
        headers: { authorization: `Bearer ${acesso}` },
      }),
    );
    return [resposta.status, (await resposta.json()).error?.code];
  };

  const troca = await pedirToken({
    grant_type: "authorization_code",
    code: codigo,
    code_verifier: "x".repeat(64),
    redirect_uri: c.retorno,
  });
  expect(troca.status).toBe(200);
  const primeiros = (await troca.json()) as { access_token: string; refresh_token: string };
  expect(await consultar(primeiros.access_token)).toEqual([403, "aceite_pendente"]);

  const renovacao = await pedirToken({
    grant_type: "refresh_token",
    refresh_token: primeiros.refresh_token,
  });
  expect(renovacao.status).toBe(200);
  const depois = (await renovacao.json()) as { access_token: string };
  expect(await consultar(depois.access_token)).toEqual([403, "aceite_pendente"]);
});
