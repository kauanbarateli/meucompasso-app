/**
 * REV2-MC03-03. Copiar para apps/web/tests/ em 262f0117 e rodar:
 *   pnpm vitest run --project banco apps/web/tests/sonda-tempo-disputa.banco.test.ts
 * O mesmo desenho de recuperacao-tempo.banco.test.ts, que só mede conta confirmada: aqui, conta por
 * confirmar contra endereço sem conta. Lança uma vez, de propósito.
 */
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, it, vi } from "vitest";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { POST as recuperar } from "../app/api/recuperar-senha/route.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

vi.mock("next/server.js", async (original) => ({
  ...(await original<typeof import("next/server.js")>()),
  after: (trabalho: unknown) =>
    void setTimeout(() => void (typeof trabalho === "function" ? trabalho() : trabalho), 0),
}));

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.stubEnv("NODE_ENV", "development");
  for (const nivel of ["log", "error"] as const) vi.spyOn(console, nivel).mockImplementation(() => {});
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const enviar = (rota: (pedido: Request) => Promise<Response>, corpo: object) =>
  rota(
    new Request(`${ORIGEM}/api/sonda`, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(corpo),
    }),
  );
const pedir = (email: string) => enviar(recuperar, { email });
const emailNovo = () => `${crypto.randomUUID()}@exemplo.invalid`;
const dormir = (ms: number) => new Promise((pronto) => setTimeout(pronto, ms));
async function assentar() {
  await dormir(20);
  await montagem().assentarEntregas();
}
const acerto = ({ com, sem }: { com: number[]; sem: number[] }) => {
  const pontos = com.flatMap((x) => sem.map((y): number => (x > y ? 1 : x === y ? 0.5 : 0)));
  return `${((pontos.reduce((soma, ponto) => soma + ponto, 0) / pontos.length) * 100).toFixed(0)}%`;
};

it("D8 o tempo da disputa", { timeout: 300_000 }, async () => {
  const linhas: string[] = [];
  for (const tamanho of [1, 40]) {
    const email = emailNovo();
    const criada = await enviar(cadastrar, {
      nome: "Pessoa sintética",
      email,
      senha: "trilha-sintetica-original",
      fuso: "UTC",
      aceite: { privacidade: 1, termos: 1 },
    });
    if (criada.status !== 200) throw new Error(`cadastro sintético: ${criada.status}`);
    const ausente = emailNovo();
    const rajada = { com: [] as number[], sem: [] as number[] };
    const seguinte = { com: [] as number[], sem: [] as number[] };
    for (let volta = 0; volta < 62; volta++) {
      for (const caso of volta % 2 ? (["com", "sem"] as const) : (["sem", "com"] as const)) {
        await assentar();
        // Sem isto a cota de 3 por hora encurtaria o caminho de quem tem conta.
        await ambiente.comoAdmin("DELETE FROM identity.email_delivery_rate");
        await ambiente.comoAdmin("DELETE FROM identity.email_sent");
        const alvo = caso === "com" ? email : ausente;
        const inicio = performance.now();
        await Promise.all(Array.from({ length: tamanho }, () => pedir(alvo)));
        const meio = performance.now();
        await dormir(1);
        const antes = performance.now();
        await pedir(emailNovo());
        if (volta < 2) continue;
        rajada[caso].push(meio - inicio);
        seguinte[caso].push(performance.now() - antes);
      }
    }
    linhas.push(`rajada de ${tamanho}: acerto=${acerto(rajada)} pedido seguinte=${acerto(seguinte)}`);
  }
  throw new Error(`SONDA D8\n${linhas.join("\n")}`);
});
