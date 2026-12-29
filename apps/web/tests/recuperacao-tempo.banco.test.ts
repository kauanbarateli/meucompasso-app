/**
 * O tempo do pedido de recuperação não diz se há conta, nem sozinho, nem em rajada, nem no pedido
 * seguinte. O trabalho de depois da resposta usa o caminho de produção (`after`), com o `after` do
 * Next trocado por um temporizador. Só dado sintético.
 */
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { POST as recuperar } from "../app/api/recuperar-senha/route.ts";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

vi.mock("next/server.js", async (original) => ({
  ...(await original<typeof import("next/server.js")>()),
  after: (trabalho: unknown) =>
    void setTimeout(() => void (typeof trabalho === "function" ? trabalho() : trabalho), 0),
}));

/** Voltas medidas. Com 60 de cada lado, o acaso passa de 65% uma vez em algumas centenas. */
const VOLTAS = 60;
let ambiente: Ambiente;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.stubEnv("NODE_ENV", "development");
  for (const nivel of ["log", "error"] as const) {
    vi.spyOn(console, nivel).mockImplementation(() => {});
  }
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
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
/** Espera o temporizador disparar e o trabalho terminar, para uma medida não pegar a anterior. */
async function assentar() {
  await new Promise((pronto) => setTimeout(pronto, 20));
  await montagem().assentarEntregas();
}

/** De cada dez pares (com, sem), em quantos o com conta foi o mais lento. */
function acerto({ com, sem }: { com: number[]; sem: number[] }) {
  const pontos = com.flatMap((x) => sem.map((y): number => (x > y ? 1 : x === y ? 0.5 : 0)));
  return pontos.reduce((soma, ponto) => soma + ponto, 0) / pontos.length;
}

it.each([1, 10, 40])(
  "numa rajada de %i, o tempo não denuncia a conta",
  { timeout: 180_000 },
  async (tamanho) => {
    const email = emailNovo();
    const criada = await enviar(cadastrar, "conta", {
      nome: "Pessoa sintética",
      email,
      senha: "trilha-sintetica-original",
      fuso: "UTC",
      aceite: textosAtuais(),
    });
    expect(criada.status).toBe(200);
    const { data } = await criada.json();
    await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = true WHERE id = $1', [
      data.conta,
    ]);
    const ausente = emailNovo();
    const rajada = { com: [] as number[], sem: [] as number[] };
    const seguinte = { com: [] as number[], sem: [] as number[] };

    // As duas primeiras voltas só aquecem.
    for (let volta = 0; volta < VOLTAS + 2; volta++) {
      for (const caso of volta % 2 ? (["com", "sem"] as const) : (["sem", "com"] as const)) {
        await assentar();
        const alvo = caso === "com" ? email : ausente;
        const inicio = performance.now();
        await Promise.all(Array.from({ length: tamanho }, () => pedir(alvo)));
        const meio = performance.now();
        await new Promise((pronto) => setTimeout(pronto, 1));
        const antes = performance.now();
        // Quem mede pergunta por um endereço que ele sabe não ter conta.
        await pedir(emailNovo());
        if (volta < 2) continue;
        rajada[caso].push(meio - inicio);
        seguinte[caso].push(performance.now() - antes);
      }
    }
    await assentar();

    process.stdout.write(
      `MEDIDA rajada de ${tamanho}: rajada acerto=${(acerto(rajada) * 100).toFixed(0)}%` +
        ` · seguinte acerto=${(acerto(seguinte) * 100).toFixed(0)}%\n`,
    );
    expect(acerto(rajada)).toBeLessThanOrEqual(0.65);
    expect(acerto(seguinte)).toBeLessThanOrEqual(0.65);
  },
);
