/**
 * REV2-OP-03. Copiar para apps/web/tests/ em d422d3a0 e rodar:
 *   pnpm vitest run --project banco apps/web/tests/sonda-teto.banco.test.ts
 * Cada caso guarda as linhas e lança uma vez, de propósito: o resumo do GitHub só mostra falhas.
 */
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, it, vi } from "vitest";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { POST as recuperar } from "../app/api/recuperar-senha/route.ts";
import { POST as trocar } from "../app/api/trocar-senha/route.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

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
afterEach(() => {
  vi.useRealTimers();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const SENHA = "trilha-sintetica-original";
const NOVA = "trilha-sintetica-de-quem-entrou";
const enviar = (
  rota: (pedido: Request) => Promise<Response>,
  dados: object,
  cabecalhos: Record<string, string> = {},
) =>
  rota(
    new Request(`${ORIGEM}/api/sonda`, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/json", ...cabecalhos },
      body: JSON.stringify(dados),
    }),
  );
async function conta() {
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  const criada = await enviar(cadastrar, {
    nome: "Pessoa sintética",
    email,
    senha: SENHA,
    fuso: "UTC",
    aceite: { privacidade: 1, termos: 1 },
  });
  if (criada.status !== 200) throw new Error(`cadastro sintético: ${criada.status}`);
  const { data } = await criada.json();
  await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = true WHERE id = $1', [
    data.conta,
  ]);
  const cookie = criada.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");
  return { email, cabecalhos: { cookie, "x-app-account": data.conta as string } };
}
const chegou = async (email: string) => {
  await montagem().assentarEntregas();
  return (montagem().caixaDeEmail?.retirar(email) ?? []).map((m) => m.tipo).join(",") || "nada";
};

it("O1 dez pedidos sem sessão e uma troca de senha deixam a dona sem recuperação", {
  timeout: 60_000,
}, async () => {
  const linhas: string[] = [];
  const { email, cabecalhos } = await conta();
  const inicio = Date.now();
  vi.useFakeTimers({ toFake: ["Date"] });
  for (const minuto of [0, 61]) {
    vi.setSystemTime(inicio + minuto * 60_000);
    const recebidos = [];
    for (let n = 0; n < 5; n++) {
      await enviar(recuperar, { email });
      recebidos.push(await chegou(email));
    }
    linhas.push(`minuto ${minuto}: ${recebidos.join(" ")}`);
  }
  vi.setSystemTime(inicio + 62 * 60_000);
  const troca = await enviar(trocar, { senhaAtual: SENHA, senha: NOVA }, cabecalhos);
  linhas.push(`troca=${troca.status} chegou=${await chegou(email)}`);
  for (const hora of [1.1, 2, 6, 12, 23, 24.1, 25.1]) {
    vi.setSystemTime(inicio + hora * 3_600_000);
    const { status } = await enviar(recuperar, { email });
    linhas.push(`hora ${hora}: resposta=${status} chegou=${await chegou(email)}`);
  }
  throw new Error(`SONDA O1\n${linhas.join("\n")}`);
});

it("O2 a fila de procuras na frente do aviso de segurança", { timeout: 120_000 }, async () => {
  const linhas: string[] = [];
  for (const pedidos of [0, 100, 1000]) {
    const { email, cabecalhos } = await conta();
    await montagem().assentarEntregas();
    const estranho = `${crypto.randomUUID()}@exemplo.invalid`;
    // A senha se confere antes; a rajada entra quando a troca já está a caminho da resposta.
    const troca = enviar(trocar, { senhaAtual: SENHA, senha: NOVA }, cabecalhos);
    await Promise.all(Array.from({ length: pedidos }, () => enviar(recuperar, { email: estranho })));
    const { status } = await troca;
    const inicio = performance.now();
    let achado = "nada";
    while (achado === "nada" && performance.now() - inicio < 30_000) {
      await new Promise((pronto) => setTimeout(pronto, 5));
      achado = (montagem().caixaDeEmail?.retirar(email) ?? []).map((m) => m.tipo).join(",") || "nada";
    }
    linhas.push(
      `${pedidos} procuras: troca=${status} aviso=${achado} em ${Math.round(performance.now() - inicio)} ms`,
    );
    await montagem().assentarEntregas();
  }
  throw new Error(`SONDA O2\n${linhas.join("\n")}`);
});
