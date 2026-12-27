import { aceitar } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST } from "../app/api/v1/comandos/route.ts";
import { GET } from "../app/api/v1/consultas/[nome]/route.ts";
import { textosAtuais } from "../legal/textos.ts";
import { proxy } from "../proxy.ts";
import * as servico from "../servidor/montagem.ts";

let ambiente: Ambiente;
let fora: Pessoa;
const linhas: string[] = [];

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: servico.MODULOS, conta: servico.CONTA });
  fora = await ambiente.pessoa();
  await aceitar(ambiente.banco, fora.titular, textosAtuais());
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.stubEnv("COFRE_CONTAS_DE_TESTE", "");
  vi.spyOn(console, "log").mockImplementation((x) => void linhas.push(String(x)));
});

it("responde como endereço inexistente e reserva a política especial à conta liberada", async () => {
  const abrir = (caminho: string, headers: Record<string, string>) =>
    proxy(new Request(`${ORIGEM}${caminho}`, { headers }));
  for (const headers of [{}, fora.cabecalhos, { cookie: "app.session_token=falso.falso" }]) {
    const cofre = await abrir("/cofre", headers);
    const ausente = await abrir("/abcde", headers);
    expect(cofre.status).toBe(ausente.status);
    expect(await cofre.text()).toBe(await ausente.text());
    expect(cofre.headers.get("content-security-policy")).not.toContain("'wasm-unsafe-eval'");
    expect(cofre.headers.get("x-middleware-request-x-cofre-nonce")).toBeNull();
  }
  vi.stubEnv("COFRE_CONTAS_DE_TESTE", fora.titular);
  try {
    const resposta = await abrir("/cofre", fora.cabecalhos);
    expect(resposta.headers.get("content-security-policy")).toContain("'wasm-unsafe-eval'");
    expect(resposta.headers.get("content-security-policy")).toContain("'nonce-");
    expect(resposta.headers.has("x-middleware-rewrite")).toBe(false);
    expect(
      (await abrir("/abcde", fora.cabecalhos)).headers.get("content-security-policy"),
    ).not.toContain("'wasm-unsafe-eval'");
  } finally {
    vi.stubEnv("COFRE_CONTAS_DE_TESTE", "");
  }
});
it.each(["content-security-policy", "content-security-policy-report-only"])(
  "limpa %s recebida e usa apenas o nonce que o proxy sorteia",
  async (recebida) => {
    const forjada = "script-src 'nonce-000000000000000000000000'";
    const politica = "content-security-policy";
    for (const caminho of [
      "/cofre",
      "/%63ofre",
      "/cof%72e",
      "/tarefas",
      "/api/v1/consultas/x",
      "/_next/static/a.js",
      "/privacidade/9999",
    ]) {
      const enviar = () =>
        proxy(
          new Request(`${ORIGEM}${caminho}`, {
            headers: { ...fora.cabecalhos, [recebida]: forjada },
          }),
        );
      const recusada = await enviar();
      expect((recusada.headers.get("x-middleware-override-headers") ?? "").split(",")).toContain(
        "cookie",
      );
      expect(recusada.headers.get(`x-middleware-request-${recebida}`)).not.toBe(forjada);
      expect(recusada.headers.get("x-middleware-request-x-cofre-nonce")).toBeNull();
      expect(recusada.headers.get(politica) ?? "").not.toContain("'wasm-unsafe-eval'");
      if (caminho === "/cofre") {
        vi.stubEnv("COFRE_CONTAS_DE_TESTE", fora.titular);
        try {
          const autorizada = await enviar();
          const csp = autorizada.headers.get(politica);
          expect(csp).toBe(autorizada.headers.get("x-middleware-request-content-security-policy"));
          const nonce = csp?.match(/'nonce-([^']+)'/)?.[1];
          expect(nonce).toHaveLength(24);
          expect(autorizada.headers.get("x-middleware-request-x-cofre-nonce")).toBe(nonce);
          expect(csp).not.toContain("'strict-dynamic'");
          expect(csp).toContain(`style-src 'self' 'nonce-${nonce}'`);
          expect(csp).not.toContain(forjada);
          expect(
            autorizada.headers.get("x-middleware-request-content-security-policy-report-only"),
          ).toBeNull();
        } finally {
          vi.stubEnv("COFRE_CONTAS_DE_TESTE", "");
        }
      }
    }
  },
);
afterAll(async () => {
  await servico.montagem().banco.fechar();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await ambiente?.fechar();
});

const normalizar = (corpo: string) => corpo.replace(/"request_id":"[^"]+"/g, '"request_id":"-"');

async function ver(atender: (pedido: Request) => Promise<Response>, pedido: Request) {
  linhas.length = 0;
  const resposta = await atender(pedido);
  const corpo = normalizar(await resposta.text());
  const diagnosticos = linhas
    .map(normalizar)
    .map((linha) => linha.replace(/"duracao_ms":\d+/g, '"duracao_ms":0'));
  return {
    status: resposta.status,
    cabecalhos: Object.fromEntries(resposta.headers),
    corpo,
    diagnosticos,
  };
}

it.each([true, false])("igual na rota publicada com sessão %s", async (autenticado) => {
  const headers: Record<string, string> = autenticado ? fora.cabecalhos : {};
  const consulta = (nome: string) => new Request(`${ORIGEM}/api/v1/consultas/${nome}`, { headers });
  const comando = (nome: string) =>
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { ...headers, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(fora.envelope(nome)),
    });

  expect(await ver(GET, consulta("situacaoDoCofre"))).toEqual(
    await ver(GET, consulta("consultaAusente")),
  );
  expect(await ver(POST, comando("configurarCofre"))).toEqual(
    await ver(POST, comando("comandoAusente")),
  );

  // A primeira pintura acrescenta consultas internamente; o nome vem da casca, não da rede.
  const api = servico.api();
  const substituir = vi.spyOn(servico, "api");
  try {
    const adicional = (nome: string) => {
      substituir.mockReturnValue({
        ...api,
        tratar: (pedido) => api.tratar(pedido, { consultasAdicionais: [nome] }),
      });
      return ver(GET, consulta("minhaConta"));
    };
    expect(await adicional("situacaoDoCofre")).toEqual(await adicional("consultaAusente"));
  } finally {
    substituir.mockRestore();
  }
});
