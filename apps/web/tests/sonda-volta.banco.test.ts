/**
 * REV2-MC03-03. Copiar para apps/web/tests/ em 262f0117 e rodar:
 *   pnpm vitest run --project banco apps/web/tests/sonda-volta.banco.test.ts
 * Cada caso guarda as linhas e lança uma vez, de propósito: o resumo do GitHub só mostra falhas.
 */
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, it, vi } from "vitest";
import { POST as comecarOutra } from "../app/api/comecar-outra-conta/route.ts";
import { POST as confirmar } from "../app/api/confirmar-email/route.ts";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { POST as entrar } from "../app/api/entrar/route.ts";
import { POST as recuperar } from "../app/api/recuperar-senha/route.ts";
import { POST as reenviar } from "../app/api/reenviar-confirmacao/route.ts";
import { POST as trocar } from "../app/api/trocar-email/route.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  for (const nivel of ["log", "error"] as const) vi.spyOn(console, nivel).mockImplementation(() => {});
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

type Conta = { titular: string; cookie: string; email: string };
const SENHA = "trilha-sintetica-original";
const NOVA = "outra-trilha-sintetica";
const ACEITE = { privacidade: 1, termos: 1 };
const HORA = 3_600_000;
const emailNovo = () => `${crypto.randomUUID()}@exemplo.invalid`;

const enviar = (rota: (pedido: Request) => Promise<Response>, corpo: object, conta?: Conta) =>
  rota(
    new Request(`${ORIGEM}/api/sonda`, {
      method: "POST",
      headers: {
        origin: ORIGEM,
        "content-type": "application/json",
        ...(conta && { cookie: conta.cookie, "x-app-account": conta.titular }),
      },
      body: JSON.stringify(corpo),
    }),
  );
const cadastro = (email: string, senha = SENHA) =>
  enviar(cadastrar, { nome: "Pessoa sintética", email, senha, fuso: "UTC", aceite: ACEITE });
async function conta(confirmada = false): Promise<Conta> {
  const email = emailNovo();
  const resposta = await cadastro(email);
  if (resposta.status !== 200) throw new Error(`cadastro sintético: ${resposta.status}`);
  const titular = (await resposta.json()).data.conta as string;
  const cookie = resposta.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");
  await montagem().assentarEntregas();
  if (confirmada)
    await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = true WHERE id = $1', [
      titular,
    ]);
  return { titular, cookie, email };
}
const caixa = async (email: string) => {
  await montagem().assentarEntregas();
  return montagem().caixaDeEmail?.retirar(email) ?? [];
};
type Mensagens = Awaited<ReturnType<typeof caixa>>;
const tipos = (mensagens: Mensagens) => mensagens.map((m) => m.tipo).join(",") || "nada";
const achar = (mensagens: Mensagens, tipo: string) => {
  const mensagem = mensagens.find((m) => m.tipo === tipo);
  return {
    token: mensagem && "link" in mensagem ? new URL(mensagem.link).hash.slice(1) : "",
    codigo: mensagem && "codigo" in mensagem ? mensagem.codigo : "",
  };
};
const outraConta = (token: string) =>
  enviar(comecarOutra, { token, nome: "Ana sintética", senha: NOVA, fuso: "UTC", aceite: ACEITE });
const textoDe = async (resposta: Response) =>
  `${resposta.status} ${((await resposta.json()) as { error?: { message?: string } }).error?.message ?? "ok"}`;
const dizer = (caso: string, linhas: string[]): never => {
  throw new Error(`SONDA ${caso}\n${linhas.join("\n")}`);
};

it("D5 queda entre a identidade e a conta", { timeout: 30_000 }, async () => {
  const linhas: string[] = [];
  const antiga = await conta();
  await caixa(antiga.email);
  await enviar(recuperar, { email: antiga.email });
  const { token } = achar(await caixa(antiga.email), "disputa");
  await ambiente.comoAdmin(
    "CREATE FUNCTION public.sonda_falha() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'sonda'; END $$",
  );
  await ambiente.comoAdmin(
    "CREATE TRIGGER sonda_falha BEFORE INSERT ON public.accounts FOR EACH ROW EXECUTE FUNCTION public.sonda_falha()",
  );
  try {
    linhas.push(`primeira=${await textoDe(await outraConta(token))}`);
  } finally {
    await ambiente.comoAdmin("DROP TRIGGER sonda_falha ON public.accounts");
    await ambiente.comoAdmin("DROP FUNCTION public.sonda_falha()");
  }
  linhas.push(
    `entrar com a senha escolhida=${(await enviar(entrar, { email: antiga.email, senha: NOVA })).status}`,
  );
  const retomada = await cadastro(antiga.email, NOVA);
  const corpo = (await retomada.json()) as { data?: { conta?: string } };
  linhas.push(
    `cadastro com os mesmos dados=${retomada.status} conta é outra=${corpo.data?.conta !== antiga.titular}`,
  );
  dizer("D5", linhas);
});

it("D6 dois cliques juntos ao confirmar uma troca, por link e por código", {
  timeout: 60_000,
}, async () => {
  const linhas: string[] = [];
  for (const via of ["link", "link", "link", "codigo", "codigo", "codigo"]) {
    const pessoa = await conta(true);
    const novo = emailNovo();
    await enviar(trocar, { email: novo, senhaAtual: SENHA }, pessoa);
    const { token, codigo } = achar(await caixa(novo), "troca");
    const prova = via === "link" ? { token } : { codigo };
    const juntos = await Promise.all([
      enviar(confirmar, prova, pessoa),
      enviar(confirmar, prova, pessoa),
    ]);
    const depois = await enviar(confirmar, prova, pessoa);
    linhas.push(`${via}: juntos=${juntos.map((r) => r.status).join(",")} depois=${depois.status}`);
  }
  dizer("D6", linhas);
});

it("D7 pedidos anônimos gastam o dia da disputa na fila", { timeout: 60_000 }, async () => {
  const linhas: string[] = [];
  const ocupante = await conta();
  await caixa(ocupante.email);
  const inicio = Date.now();
  vi.useFakeTimers({ toFake: ["Date"] });
  for (const hora of [0, 1.02, 2.04, 3.06]) {
    vi.setSystemTime(inicio + hora * HORA);
    const recebidos = [];
    for (let n = 0; n < 3; n++) {
      await enviar(recuperar, { email: ocupante.email });
      recebidos.push(tipos(await caixa(ocupante.email)));
    }
    linhas.push(`hora ${hora}: ${recebidos.join(" ")}`);
  }
  for (const hora of [4.2, 8, 12, 20, 24.2]) {
    vi.setSystemTime(inicio + hora * HORA);
    await enviar(recuperar, { email: ocupante.email });
    linhas.push(`dona na hora ${hora}: chegou=${tipos(await caixa(ocupante.email))}`);
  }
  dizer("D7", linhas);
});

it("D9 quanto chega a um endereço alheio em um dia", { timeout: 120_000 }, async () => {
  const linhas: string[] = [];
  for (const confirmada of [true, false]) {
    const alvo = await conta(confirmada);
    const curiosa = await conta(true);
    await caixa(alvo.email);
    const total: Record<string, number> = {};
    const inicio = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    await enviar(trocar, { email: alvo.email, senhaAtual: SENHA }, curiosa);
    for (let hora = 0; hora < 23; hora++) {
      vi.setSystemTime(inicio + hora * 1.01 * HORA);
      for (let n = 0; n < 6; n++) await enviar(recuperar, { email: alvo.email });
      for (let n = 0; n < 4; n++) await enviar(reenviar, {}, curiosa);
      if (!confirmada) for (let n = 0; n < 4; n++) await enviar(reenviar, {}, alvo);
      for (const { tipo } of await caixa(alvo.email)) total[tipo] = (total[tipo] ?? 0) + 1;
    }
    vi.useRealTimers();
    linhas.push(`${confirmada ? "conta confirmada" : "conta por confirmar"}: ${JSON.stringify(total)}`);
  }
  dizer("D9", linhas);
});
