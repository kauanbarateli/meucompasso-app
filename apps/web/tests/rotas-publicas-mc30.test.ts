/** Rotas que não leem conteúdo de conta: o cookie e o identificador não mudam a resposta. */
import { afterEach, expect, it, vi } from "vitest";
import { GET as ausente } from "../app/api/[...caminho]/route.ts";
import { POST as diagnostico } from "../app/api/operacao/diagnostico/route.ts";
import { GET as painel } from "../app/api/operacao/route.ts";
import { GET as vivo } from "../app/api/operacao/vivo/route.ts";
import { GET as raiz } from "../app/api/route.ts";
import { GET as banco } from "../app/api/saude/banco/route.ts";
import { GET as saude } from "../app/api/saude/route.ts";

afterEach(() => vi.unstubAllEnvs());

const rotas: readonly [string, (pedido: Request) => Response | Promise<Response>][] = [
  ["/api", () => raiz()],
  ["/api/[...caminho]", () => ausente()],
  ["/api/operacao", painel],
  ["/api/operacao/diagnostico", diagnostico],
  ["/api/operacao/vivo", () => vivo()],
  ["/api/saude", () => saude()],
  ["/api/saude/banco", banco],
  ...Object.entries(
    import.meta.glob<{ GET: () => Response }>(
      "../app/.well-known/oauth-protected-resource/**/route.ts",
    ),
  ).map(([arquivo, carregar]): [string, () => Promise<Response>] => [
    arquivo.replace("../app", "").replace(/\/route\.ts$/, ""),
    async () => (await carregar()).GET(),
  ]),
];

it.each(rotas)(
  "%s não usa uma sessão de pessoa nem devolve seu identificador",
  async (caminho, tratar) => {
    vi.stubEnv("APP_ORIGEM", "https://exemplo.invalid");
    vi.stubEnv("SAUDE_SEGREDO", "segredo-sintetico-da-operacao");
    vi.stubEnv("DIAGNOSTICO_ATIVO", "0");
    const pedir = (marca: string) =>
      tratar(
        new Request(`https://exemplo.invalid${caminho}`, {
          method: caminho.endsWith("diagnostico") ? "POST" : "GET",
          headers: { cookie: `sessao=${marca}`, "x-app-account": marca },
        }),
      );
    const a = await pedir("MARCADOR-CONTA-A");
    const b = await pedir("MARCADOR-CONTA-B");
    const respostaA = await a.text();
    const respostaB = await b.text();
    expect(a.status).toBe(b.status);
    expect(respostaA).toBe(respostaB);
    expect(respostaA).not.toContain("MARCADOR-CONTA-");
  },
);
