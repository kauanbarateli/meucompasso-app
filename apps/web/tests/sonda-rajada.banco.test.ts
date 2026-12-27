const LINHAS: string[] = [];
/**
 * REV-OP-03. Copiar para apps/web/tests/ e rodar com --silent=false:
 *   pnpm vitest run --project banco --silent=false apps/web/tests/sonda-rajada.banco.test.ts
 * Roda igual em 2530e793 e em 79d79132 (antes da fila): compare os dois. O trabalho de depois da
 * resposta usa o caminho de produção (`after`), com o `after` do Next trocado por um temporizador.
 */
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { POST as recuperar } from "../app/api/recuperar-senha/route.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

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
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const enviar = (rota: (pedido: Request) => Promise<Response>, caminho: string, dados: object) =>
  rota(
    new Request(`${ORIGEM}/api/${caminho}`, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(dados),
    }),
  );
const pedir = (email: string) => enviar(recuperar, "recuperar-senha", { email });
const emailNovo = () => `${crypto.randomUUID()}@exemplo.invalid`;
const dormir = (ms: number) => new Promise((pronto) => setTimeout(pronto, ms));

it("R1 pedido seguinte a uma rajada, com e sem conta", { timeout: 120_000 }, async () => {
  const email = emailNovo();
  const criada = await enviar(cadastrar, "conta", {
    nome: "Pessoa sintética",
    email,
    senha: "trilha-sintetica-original",
    fuso: "UTC",
    aceite: { privacidade: 1, termos: 1 },
  });
  expect(criada.status).toBe(200);
  const { data } = await criada.json();
  await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = true WHERE id = $1', [data.conta]);
  const ausente = emailNovo();

  for (const tamanho of [1, 10, 40]) {
    const rajada: Record<string, number[]> = { com: [], sem: [] };
    const seguinte: Record<string, number[]> = { com: [], sem: [] };
    for (let volta = 0; volta < 22; volta++) {
      for (const caso of volta % 2 ? ["com", "sem"] : ["sem", "com"]) {
        await dormir(150);
        const alvo = caso === "com" ? email : ausente;
        const inicio = performance.now();
        await Promise.all(Array.from({ length: tamanho }, () => pedir(alvo)));
        const meio = performance.now();
        await dormir(1);
        const antes = performance.now();
        // Quem mede pergunta por um endereço que ele sabe não ter conta.
        await pedir(emailNovo());
        if (volta < 2) continue;
        rajada[caso]?.push(meio - inicio);
        seguinte[caso]?.push(performance.now() - antes);
      }
    }
    const mediana = (valores: number[] = []) => valores.toSorted((x, y) => x - y)[valores.length >> 1] ?? 0;
    const separa = (grupos: Record<string, number[]>) => {
      const { com = [], sem = [] } = grupos;
      const acima = com.flatMap((x) => sem.map((y) => (x > y ? 1 : x === y ? 0.5 : 0) as number));
      return acima.reduce((soma, x) => soma + x, 0) / (acima.length || 1);
    };
    LINHAS.push(
      `REV R1 rajada de ${tamanho}: rajada com=${mediana(rajada.com).toFixed(1)}ms sem=${mediana(rajada.sem).toFixed(1)}ms` +
        ` acerto=${(separa(rajada) * 100).toFixed(0)}% · seguinte com=${mediana(seguinte.com).toFixed(1)}ms` +
        ` sem=${mediana(seguinte.sem).toFixed(1)}ms acerto=${(separa(seguinte) * 100).toFixed(0)}%\n`,
    );
  }
});

for (let i = 0; i < 14; i++) it(`REV ${i}`, () => { if (LINHAS[i]) throw new Error(LINHAS[i]); });
