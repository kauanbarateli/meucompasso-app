const LINHAS: string[] = [];
/**
 * REV-OP-03. Copiar para apps/web/tests/ em 2530e793 e rodar com --silent=false:
 *   pnpm vitest run --project banco --silent=false apps/web/tests/sonda-limite.banco.test.ts
 * Pelas rotas: quem tem a senha da pessoa segura o aviso e a recuperação dela. Só imprime.
 */
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as conferir } from "../app/api/conferir-recuperacao/route.ts";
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
});
afterAll(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const enviar = (
  rota: (pedido: Request) => Promise<Response>,
  caminho: string,
  dados: object,
  cabecalhos: Record<string, string> = {},
) =>
  rota(
    new Request(`${ORIGEM}/api/${caminho}`, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/json", ...cabecalhos },
      body: JSON.stringify(dados),
    }),
  );

it("L1 cinco pedidos e uma troca de senha seguram o aviso e a recuperação", async () => {
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  const senha = "trilha-sintetica-original";
  const criada = await enviar(cadastrar, "conta", {
    nome: "Pessoa sintética",
    email,
    senha,
    fuso: "UTC",
    aceite: { privacidade: 1, termos: 1 },
  });
  expect(criada.status).toBe(200);
  const { data } = await criada.json();
  await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = true WHERE id = $1', [data.conta]);
  const cookie = criada.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const caixa = async () => {
    await montagem().assentarEntregas();
    return montagem().caixaDeEmail?.retirar(email) ?? [];
  };
  const pedir = () => enviar(recuperar, "recuperar-senha", { email });
  const tipos = (mensagens: { tipo: string }[]) => mensagens.map((m) => m.tipo).join(",") || "nada";

  const links: string[] = [];
  for (let n = 0; n < 5; n++) {
    await pedir();
    for (const m of await caixa()) if (m.tipo === "recuperacao") links.push(new URL(m.link).hash.slice(1));
  }
  const troca = await enviar(
    trocar,
    "trocar-senha",
    { senhaAtual: senha, senha: "trilha-sintetica-de-quem-entrou" },
    { cookie, "x-app-account": data.conta },
  );
  const naHora = tipos(await caixa());
  const situacoes = [];
  for (const token of links) situacoes.push((await enviar(conferir, "conferir-recuperacao", { token })).status);
  const linhas = [`troca=${troca.status} aviso na hora=${naHora} links já entregues=${situacoes.join(",")}`];

  const inicio = Date.now();
  vi.useFakeTimers({ toFake: ["Date"] });
  for (const minuto of [1, 15, 30, 45, 59, 61]) {
    vi.setSystemTime(inicio + minuto * 60_000);
    const { status } = await pedir();
    linhas.push(`minuto ${minuto}: resposta=${status} chegou=${tipos(await caixa())}`);
  }
  for (const linha of linhas) LINHAS.push(`REV L1 ${linha}\n`);
});

for (let i = 0; i < 14; i++) it(`REV ${i}`, () => { if (LINHAS[i]) throw new Error(LINHAS[i]); });
