/**
 * REV-MC03-03. Copiar para apps/web/tests/ em 0d8779f4 e rodar:
 *   pnpm vitest run --project banco apps/web/tests/sonda-disputa.banco.test.ts
 * Cada caso guarda as linhas e lança uma vez, de propósito: o resumo do GitHub só mostra falhas.
 */
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, it, vi } from "vitest";
import { POST as comecarOutra } from "../app/api/comecar-outra-conta/route.ts";
import { POST as confirmar } from "../app/api/confirmar-email/route.ts";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { POST as entrar } from "../app/api/entrar/route.ts";
import { POST as redefinir } from "../app/api/nova-senha/route.ts";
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
});
afterEach(() => {
  vi.useRealTimers();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

type Conta = { titular: string; cookie: string; email: string };
const SENHA = "trilha-sintetica-original";
const NOVA = "outra-trilha-sintetica";
const ACEITE = { privacidade: 1, termos: 1 };
const emailNovo = () => `${crypto.randomUUID()}@exemplo.invalid`;
const dormir = (ms: number) => new Promise((pronto) => setTimeout(pronto, ms));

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
async function conta(email = emailNovo(), confirmada = false): Promise<Conta> {
  const resposta = await cadastro(email);
  if (resposta.status !== 200) throw new Error(`cadastro sintético: ${resposta.status}`);
  const titular = (await resposta.json()).data.conta as string;
  const cookie = resposta.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");
  await dormir(150);
  if (confirmada)
    await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = true WHERE id = $1', [
      titular,
    ]);
  return { titular, cookie, email };
}
/** Espera o que é entregue depois da resposta e esvazia a caixa. */
const caixa = async (email: string) => {
  await dormir(150);
  return montagem().caixaDeEmail?.retirar(email) ?? [];
};
const tipos = (mensagens: { tipo: string }[]) => mensagens.map((m) => m.tipo).join(",") || "nada";
const tokenDe = (mensagens: Awaited<ReturnType<typeof caixa>>, tipo: string) => {
  const mensagem = mensagens.find((m) => m.tipo === tipo);
  return mensagem && "link" in mensagem ? new URL(mensagem.link).hash.slice(1) : "";
};
const zerarLimite = () => ambiente.comoAdmin("DELETE FROM identity.email_delivery_rate");
const outraConta = (token: string) =>
  enviar(comecarOutra, { token, nome: "Ana sintética", senha: NOVA, fuso: "UTC", aceite: ACEITE });
const textoDe = async (resposta: Response) =>
  `${resposta.status} ${((await resposta.json()) as { error?: { message?: string } }).error?.message ?? "ok"}`;
const dizer = (caso: string, linhas: string[]): never => {
  throw new Error(`SONDA ${caso}\n${linhas.join("\n")}`);
};

it("D1 quem ocupou o endereço segura a disputa", { timeout: 60_000 }, async () => {
  const linhas: string[] = [];
  const livre = await conta();
  await caixa(livre.email);
  await enviar(recuperar, { email: livre.email });
  linhas.push(`controle, sem reenvio: chegou=${tipos(await caixa(livre.email))}`);

  const ocupante = await conta();
  const inicio = Date.now();
  vi.useFakeTimers({ toFake: ["Date"] });
  for (const minuto of [0, 61, 122]) {
    vi.setSystemTime(inicio + minuto * 60_000);
    const reenvios = [];
    for (let n = 0; n < 3; n++) reenvios.push((await enviar(reenviar, {}, ocupante)).status);
    await caixa(ocupante.email);
    const { status } = await enviar(recuperar, { email: ocupante.email });
    linhas.push(
      `minuto ${minuto}: reenvios=${reenvios.join(",")} pedido da dona=${status} chegou=${tipos(await caixa(ocupante.email))}`,
    );
  }
  vi.useRealTimers();

  await zerarLimite();
  const alvo = await conta();
  const terceira = await conta(emailNovo(), true);
  await zerarLimite();
  for (let n = 0; n < 3; n++) {
    await enviar(trocar, { email: alvo.email, senhaAtual: SENHA }, terceira);
    await dormir(150);
  }
  await caixa(alvo.email);
  await enviar(recuperar, { email: alvo.email });
  linhas.push(`conta de terceiro pediu troca 3x: chegou à dona=${tipos(await caixa(alvo.email))}`);

  await zerarLimite();
  for (let n = 0; n < 3; n++) await enviar(recuperar, { email: alvo.email });
  await caixa(alvo.email);
  linhas.push(
    `3 pedidos sem sessão: titular reenvia=${await textoDe(await enviar(reenviar, {}, alvo))}`,
  );
  dizer("D1", linhas);
});

it("D2 o endereço reservado já ocupado", { timeout: 30_000 }, async () => {
  const linhas: string[] = [];
  const ocupante = await conta();
  await caixa(ocupante.email);
  const reservado = await cadastro(`${ocupante.titular}@separada.invalid`);
  linhas.push(`cadastro em <id>@separada.invalid=${await textoDe(reservado)}`);
  for (const vez of [1, 2]) {
    await zerarLimite();
    await enviar(recuperar, { email: ocupante.email });
    const token = tokenDe(await caixa(ocupante.email), "disputa");
    linhas.push(
      `disputa ${vez}: link=${Boolean(token)} resposta=${await textoDe(await outraConta(token))}`,
    );
  }
  const [dono] = await ambiente.comoAdmin<{ id: string }>(
    'SELECT id FROM identity."user" WHERE email = $1',
    [ocupante.email],
  );
  linhas.push(`endereço continua com quem ocupou=${dono?.id === ocupante.titular}`);
  dizer("D2", linhas);
});

it("D3 link de senha pedido no endereço antigo depois da troca", { timeout: 30_000 }, async () => {
  const linhas: string[] = [];
  const pessoa = await conta(emailNovo(), true);
  await caixa(pessoa.email);
  const novo = emailNovo();
  await enviar(trocar, { email: novo, senhaAtual: SENHA }, pessoa);
  const confirmacao = tokenDe(await caixa(novo), "confirmacao");
  await enviar(recuperar, { email: pessoa.email });
  const antigo = tokenDe(await caixa(pessoa.email), "recuperacao");
  linhas.push(`link pedido no antigo com a troca pendente=${Boolean(antigo)}`);
  linhas.push(`confirmar o novo=${(await enviar(confirmar, { token: confirmacao }, pessoa)).status}`);
  const [atual] = await ambiente.comoAdmin<{ email: string }>(
    'SELECT email FROM identity."user" WHERE id = $1',
    [pessoa.titular],
  );
  linhas.push(`endereço já é o novo=${atual?.email === novo}`);
  linhas.push(
    `nova-senha com o link do antigo=${await textoDe(await enviar(redefinir, { token: antigo, senha: NOVA }))}`,
  );
  linhas.push(
    `entrar com a senha da pessoa=${(await enviar(entrar, { email: novo, senha: SENHA })).status}`,
  );
  linhas.push(
    `entrar com a senha de quem tinha o link=${(await enviar(entrar, { email: novo, senha: NOVA })).status}`,
  );
  dizer("D3", linhas);
});

it("D4 o 429 conta se o endereço tem conta por confirmar", { timeout: 60_000 }, async () => {
  const linhas: string[] = [];
  const casos = {
    "sem conta": emailNovo(),
    "conta confirmada": (await conta(emailNovo(), true)).email,
    "conta por confirmar": (await conta()).email,
  };
  for (const [nome, email] of Object.entries(casos)) {
    const curiosa = await conta(emailNovo(), true);
    await zerarLimite();
    await enviar(trocar, { email, senhaAtual: SENHA }, curiosa);
    await dormir(150);
    await enviar(recuperar, { email });
    const respostas = [];
    for (let n = 0; n < 3; n++) respostas.push((await enviar(reenviar, {}, curiosa)).status);
    linhas.push(`${nome}: reenvios=${respostas.join(",")}`);
  }
  dizer("D4", linhas);
});

it("D5 queda entre a identidade e a conta", { timeout: 30_000 }, async () => {
  const linhas: string[] = [];
  const antiga = await conta();
  await caixa(antiga.email);
  await enviar(recuperar, { email: antiga.email });
  const token = tokenDe(await caixa(antiga.email), "disputa");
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
  linhas.push(`tentar de novo=${await textoDe(await outraConta(token))}`);
  await zerarLimite();
  await enviar(recuperar, { email: antiga.email });
  linhas.push(`pedir outro link: chegou=${tipos(await caixa(antiga.email))}`);
  linhas.push(
    `entrar com a senha escolhida=${(await enviar(entrar, { email: antiga.email, senha: NOVA })).status}`,
  );
  linhas.push(
    `cadastro com outra senha=${await textoDe(await cadastro(antiga.email, "terceira-trilha-sintetica"))}`,
  );
  const retomada = await cadastro(antiga.email, NOVA);
  const corpo = (await retomada.json()) as { data?: { conta?: string } };
  linhas.push(
    `cadastro com a mesma senha=${retomada.status} conta é outra=${corpo.data?.conta !== antiga.titular}`,
  );
  dizer("D5", linhas);
});

it("D6 dois cliques juntos ao confirmar uma troca", { timeout: 60_000 }, async () => {
  const linhas: string[] = [];
  for (let n = 0; n < 5; n++) {
    const pessoa = await conta(emailNovo(), true);
    const novo = emailNovo();
    await enviar(trocar, { email: novo, senhaAtual: SENHA }, pessoa);
    const token = tokenDe(await caixa(novo), "confirmacao");
    const juntos = await Promise.all([
      enviar(confirmar, { token }, pessoa),
      enviar(confirmar, { token }, pessoa),
    ]);
    const depois = await enviar(confirmar, { token }, pessoa);
    linhas.push(`juntos=${juntos.map((r) => r.status).join(",")} depois=${depois.status}`);
  }
  dizer("D6", linhas);
});
