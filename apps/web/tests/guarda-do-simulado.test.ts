/** A credencial do Google simulado não sai desta máquina quando o Google é o de verdade. */
import { CredencialRejeitadaPeloGoogle } from "@app/conectores/google/calendarios";
import { afterAll, expect, it, vi } from "vitest";
import { register } from "../instrumentation.desenvolvimento.ts";
import { barrarCredencialSimulada } from "../servidor/guarda-do-simulado.ts";
import { provedoresConfigurados, transporteDoGoogle } from "../servidor/registro-provedores.ts";

const SIMULADO = "segredo-simulado-renovacao-sintetica";
const sinal = () => AbortSignal.timeout(2_000);

afterAll(() => vi.unstubAllEnvs());

function doGoogle() {
  const saiu: string[] = [];
  const [google] = provedoresConfigurados(
    {
      GOOGLE_CLIENT_ID: "123-sintetico.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "segredo-falso-de-teste",
      APP_ORIGEM: "http://localhost:3227",
    },
    barrarCredencialSimulada(async (pedido) => {
      saiu.push(pedido.url);
      return new Response(null, { status: 503 });
    }),
    () => Date.parse("2026-12-27T12:00:00Z"),
  );
  if (!google?.listarCalendarios) throw new Error("Sem o Google configurado.");
  return { google, listar: google.listarCalendarios, saiu };
}

it("a renovação pede reconexão sem chamar o Google", async () => {
  const { google, saiu } = doGoogle();

  expect(await google.autorizador.renovar(SIMULADO, sinal())).toEqual({
    situacao: "precisa_reconectar",
    motivo: "expirada",
  });
  expect(saiu).toEqual([]);
});

it("a desconexão se completa sem chamar o Google", async () => {
  const { google, saiu } = doGoogle();

  await google.autorizador.revogar(
    { acesso: "segredo-simulado-acesso-sintetico", renovacao: SIMULADO },
    sinal(),
  );
  expect(saiu).toEqual([]);
});

it("a leitura é recusada aqui, como acesso vencido", async () => {
  const { listar, saiu } = doGoogle();

  await expect(listar("segredo-simulado-acesso-sintetico", sinal())).rejects.toBeInstanceOf(
    CredencialRejeitadaPeloGoogle,
  );
  expect(saiu).toEqual([]);
});

it("a credencial de verdade passa", async () => {
  const { listar, saiu } = doGoogle();

  await expect(listar("ya29.sintetico", sinal())).rejects.toThrow();
  expect(saiu).toEqual(["https://www.googleapis.com/calendar/v3/users/me/calendarList"]);
});

it("a credencial simulada do ClickUp, que vai sem Bearer, também não sai", async () => {
  const saiu = vi.fn(async () => new Response(null, { status: 503 }));
  const guardado = barrarCredencialSimulada(saiu);
  const pedir = (authorization: string) =>
    guardado(new Request("https://api.clickup.com/api/v2/user", { headers: { authorization } }));

  expect((await pedir("segredo-simulado-acesso-sintetico")).status).toBe(401);
  expect(saiu).not.toHaveBeenCalled();

  expect((await pedir("pk_chave-sintetica")).status).toBe(503);
});

it("o seletor volta para o endereço que o comando manda cadastrar", () => {
  const endereco = doGoogle().google.seletorDrive?.endereco({
    // O estado tem o tamanho do sorteado pelo serviço; o endereço recusa um curto.
    estado: "e".repeat(43),
    desafio: "d".repeat(43),
  });

  expect(new URL(endereco ?? "").searchParams.get("redirect_uri")).toBe(
    "http://localhost:3227/api/conexoes/google/seletor/retorno",
  );
});

it("a escrita na agenda de verdade só é oferecida com a chave dela", () => {
  const oferecidas = (extra: Record<string, string>) =>
    provedoresConfigurados(
      {
        GOOGLE_CLIENT_ID: "123-sintetico.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET: "segredo-falso-de-teste",
        ...extra,
      },
      async () => new Response(null, { status: 503 }),
      () => 0,
    )[0]?.permissoes.map(({ id }) => id);

  expect(oferecidas({})).not.toContain("alterar_eventos");
  expect(oferecidas({ GOOGLE_AGENDA_ESCRITA: "sim" })).toContain("alterar_eventos");
  expect(oferecidas({ GOOGLE_AGENDA_ESCRITA: "sim" })).not.toContain("enviar_gmail");
});

it("ler o Gmail de verdade tem chave própria, e ela não liga o envio", () => {
  const oferecidas = (extra: Record<string, string>) =>
    provedoresConfigurados(
      {
        GOOGLE_CLIENT_ID: "123-sintetico.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET: "segredo-falso-de-teste",
        ...extra,
      },
      async () => new Response(null, { status: 503 }),
      () => 0,
    )[0]?.permissoes.map(({ id }) => id);

  expect(oferecidas({})).not.toContain("consultar_gmail");
  expect(oferecidas({ GOOGLE_GMAIL_LEITURA: "sim" })).toContain("consultar_gmail");
  expect(oferecidas({ GOOGLE_GMAIL_LEITURA: "sim" })).not.toContain("enviar_gmail");
});

it("enviar pelo Gmail de verdade pede a chave do envio e a da leitura", () => {
  const oferece = (extra: Record<string, string>) =>
    provedoresConfigurados(
      {
        GOOGLE_CLIENT_ID: "123-sintetico.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET: "segredo-falso-de-teste",
        ...extra,
      },
      async () => new Response(null, { status: 503 }),
      () => 0,
    )[0]?.permissoes.some(({ id }) => id === "enviar_gmail");

  expect(oferece({ GOOGLE_GMAIL_ENVIO: "sim" })).toBe(false);
  expect(oferece({ GOOGLE_GMAIL_LEITURA: "sim" })).toBe(false);
  expect(oferece({ GOOGLE_GMAIL_LEITURA: "sim", GOOGLE_GMAIL_ENVIO: "sim" })).toBe(true);
});

it("a foto pelos contatos de verdade tem chave própria, com o escopo só de leitura", () => {
  const google = (extra: Record<string, string>) =>
    provedoresConfigurados(
      {
        GOOGLE_CLIENT_ID: "123-sintetico.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET: "segredo-falso-de-teste",
        ...extra,
      },
      async () => new Response(null, { status: 503 }),
      () => 0,
    )[0];

  expect(google({})?.servico).toBe("google");
  expect(google({})?.buscarFoto).toBeUndefined();
  const ligado = google({ GOOGLE_CONTATOS_FOTOS: "sim" });
  expect(ligado?.buscarFoto).toBeDefined();
  expect(ligado?.permissoes.find(({ id }) => id === "consultar_fotos")?.escopos).toEqual([
    "https://www.googleapis.com/auth/contacts.readonly",
  ]);
});

it("onde o simulador é instalado, a guarda vai junto", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  await register();
  const saiu = vi.fn(async () => new Response(null, { status: 503 }));

  const resposta = await transporteDoGoogle(saiu)(
    new Request("https://www.googleapis.com/calendar/v3/users/me/calendarList", {
      headers: { authorization: "Bearer segredo-simulado-acesso-sintetico" },
    }),
  );

  expect(resposta.status).toBe(401);
  expect(saiu).not.toHaveBeenCalled();
});
