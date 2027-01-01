/**
 * O `uso:google` num ambiente com conta do Google simulado conectada, na montagem que o site usa:
 * nada dela vai ao Google, a tela continua de pé, a conta pede reconexão e se desconecta.
 */
import { randomBytes } from "node:crypto";
import { aceitar } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { textosAtuais } from "../../legal/textos.ts";
import { CONTA, MODULOS } from "../../servidor/montagem.ts";

type Instancia = ReturnType<typeof import("../../servidor/montagem.ts")["montar"]>;

let ambiente: Ambiente;
let a: Pessoa;
let instancia: Instancia;
const paraFora: string[] = [];

const cabecalhos = () => ({ ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" });

/** Um serviço que sobe: registra os simuladores, como o ambiente de uso, e monta. */
async function subir() {
  vi.resetModules();
  const [{ register }, montagem] = await Promise.all([
    import("../../instrumentation.desenvolvimento.ts"),
    import("../../servidor/montagem.ts"),
  ]);
  await register();
  return montagem.montar(() => {});
}

async function comandar(comando: string, changes: object, extra: object) {
  const resposta = await instancia.api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: cabecalhos(),
      body: JSON.stringify(
        a.envelope(comando, { changes, created_at: new Date().toISOString(), ...extra }),
      ),
    }),
  );
  return ((await resposta.json()) as { receipt?: { result?: string } }).receipt?.result;
}

const autorizar = () =>
  instancia.rotasDeConexao.autorizar(
    new Request(`${ORIGEM}/api/conexoes/google/autorizar`, {
      method: "POST",
      headers: cabecalhos(),
      body: "{}",
    }),
    "google",
  );

async function contas() {
  const resposta = await instancia.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/contasConectadas`, { headers: a.cabecalhos }),
  );
  expect(resposta.status).toBe(200);
  return ((await resposta.json()) as { data: { conexoes: { id: string; situacao: string }[] } })
    .data.conexoes;
}

/** Traz para agora o que estava marcado para depois, e roda, inclusive o que isso agendar. */
async function rodarTrabalhos() {
  for (let vez = 0; vez < 3; vez += 1) {
    await ambiente.comoAdmin("UPDATE jobs SET run_at = now() WHERE owner_id = $1", [a.titular]);
    await instancia.executor.executar();
  }
}

async function uma<T>(texto: string): Promise<T> {
  const [linha] = await ambiente.comoAdmin<T>(texto, [a.titular]);
  if (!linha) throw new Error(`Sem linha: ${texto}`);
  return linha;
}

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  a = await ambiente.pessoa();
  await aceitar(ambiente.banco, a.titular, textosAtuais());

  const { host, port, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://app_service@${host}:${port}/${database}`);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("CONEXOES_CHAVES", `1:${randomBytes(32).toString("base64")}`);
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.doMock("next/server", async (original) => ({
    ...(await original<object>()),
    after: () => {},
  }));

  // Antes: o ambiente no simulado, com uma conta conectada e um calendário à vista.
  instancia = await subir();
  const inicio = await autorizar();
  const { data } = (await inicio.json()) as { data: { endereco: string } };
  const simulado = instancia.simulados.find((item) => item.servico === "google");
  if (!simulado) throw new Error("Sem o Google simulado.");
  const volta = simulado.autorizador.decidir(data.endereco, {
    conta: { id: "conta-1", rotulo: "Conta sintética" },
  });
  const retorno = await instancia.rotasDeConexao.retorno(
    new Request(volta, { headers: { cookie: a.cookie } }),
    "google",
  );
  expect(retorno.headers.get("location")).toContain("resultado=conectado");
  await rodarTrabalhos();
  const calendario = await uma<{ id: string; version: number }>(
    "SELECT id, version FROM google_calendars WHERE owner_id = $1 ORDER BY external_id LIMIT 1",
  );
  expect(
    await comandar(
      "escolherCalendarioDoGoogle",
      { visible: { seen: false, next: true } },
      { entity_id: calendario.id, observed_version: calendario.version },
    ),
  ).toBe("applied");
  await rodarTrabalhos();

  // Depois: as chaves chegam e o serviço é religado.
  vi.stubEnv("GOOGLE_CLIENT_ID", "123-sintetico.apps.googleusercontent.com");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "segredo-falso-de-teste");
  vi.stubGlobal("fetch", async (pedido: Request) => {
    paraFora.push(pedido.url);
    return new Response(null, { status: 503 });
  });
  instancia = await subir();
}, 300_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await ambiente?.fechar();
});

it("a conta simulada pede reconexão, com a tela de pé e nada enviado ao Google", async () => {
  expect((await contas()).map(({ situacao }) => situacao)).toEqual(["conectado"]);

  await rodarTrabalhos();

  expect((await contas()).map(({ situacao }) => situacao)).toEqual(["precisa_reconectar"]);
  expect(paraFora).toEqual([]);
}, 120_000);

it("ela se desconecta, e a conta verdadeira é pedida ao Google com o retorno cadastrado", async () => {
  const { id, version } = await uma<{ id: string; version: number }>(
    "SELECT id, version FROM connections WHERE owner_id = $1 AND service = 'google'",
  );
  expect(
    await comandar(
      "desconectarServico",
      { connected: { seen: true, next: false } },
      { entity_id: id, observed_version: version },
    ),
  ).toBe("applied");
  await rodarTrabalhos();

  expect(await contas()).toEqual([]);
  expect(paraFora).toEqual([]);

  const { data } = (await (await autorizar()).json()) as { data: { endereco: string } };
  const endereco = new URL(data.endereco);
  expect(endereco.origin).toBe("https://accounts.google.com");
  expect(endereco.searchParams.get("redirect_uri")).toBe(`${ORIGEM}/api/conexoes/google/retorno`);
}, 120_000);

it("a escrita na agenda de verdade só liga com a chave dela", async () => {
  const disponivel = async () => {
    const resposta = await instancia.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/semanaDaAgenda`, { headers: a.cabecalhos }),
    );
    expect(resposta.status).toBe(200);
    return ((await resposta.json()) as { data: { google_write_available: boolean } }).data
      .google_write_available;
  };
  expect(await disponivel()).toBe(false);

  vi.stubEnv("GOOGLE_AGENDA_ESCRITA", "sim");
  instancia = await subir();

  expect(await disponivel()).toBe(true);
  expect(paraFora).toEqual([]);
}, 120_000);

it("o Gmail de verdade só aparece com a chave dele, e enviar pede outra", async () => {
  const listar = async () => {
    const resposta = await instancia.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/pesquisarGmail`, {
        method: "POST",
        headers: cabecalhos(),
        body: JSON.stringify({ listar: "true" }),
      }),
    );
    expect(resposta.status).toBe(200);
    return ((await resposta.json()) as { data: Record<string, unknown> }).data;
  };
  vi.stubEnv("GOOGLE_AGENDA_ESCRITA", "");
  instancia = await subir();
  expect(await listar()).toMatchObject({ disponivel: false });

  vi.stubEnv("GOOGLE_GMAIL_LEITURA", "sim");
  instancia = await subir();

  expect(await listar()).toMatchObject({ disponivel: true, somente_leitura: true });

  vi.stubEnv("GOOGLE_GMAIL_ENVIO", "sim");
  instancia = await subir();

  const comEnvio = await listar();
  // A falta de `envio_simulado` é o que a tela lê como envio de verdade.
  expect(comEnvio).toMatchObject({ disponivel: true });
  expect(comEnvio).not.toHaveProperty("envio_simulado");
  expect(comEnvio).not.toHaveProperty("somente_leitura");
  expect(paraFora).toEqual([]);
}, 120_000);
