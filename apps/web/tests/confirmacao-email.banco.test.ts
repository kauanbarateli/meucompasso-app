import { identificador } from "@app/base/identificadores";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import pg from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { POST as comecarOutra } from "../app/api/comecar-outra-conta/route.ts";
import { POST as confirmar } from "../app/api/confirmar-email/route.ts";
import { POST as cadastrar } from "../app/api/conta/route.ts";
import { POST as entrar } from "../app/api/entrar/route.ts";
import { POST as recuperar } from "../app/api/recuperar-senha/route.ts";
import { POST as reenviar } from "../app/api/reenviar-confirmacao/route.ts";
import { POST as trocar } from "../app/api/trocar-email/route.ts";
import { POST as trocarSenha } from "../app/api/trocar-senha/route.ts";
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
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});
function enviar(rota: (r: Request) => Promise<Response>, corpo: object, cookie = "", conta = "") {
  return rota(
    new Request(`${ORIGEM}/api/confirmar-email`, {
      method: "POST",
      headers: {
        origin: ORIGEM,
        "content-type": "application/json",
        ...(cookie && { cookie }),
        ...(conta && { "x-app-account": conta }),
      },
      body: JSON.stringify(corpo),
    }),
  );
}

async function criarContaSintetica() {
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  const resposta = await enviar(cadastrar, {
    nome: "Pessoa sintética",
    email,
    senha: "trilha-sintetica-original",
    fuso: "UTC",
    aceite: { privacidade: 1, termos: 1 },
  });
  expect(resposta.status).toBe(200);
  const titular = (await resposta.json()).data.conta as string;
  const cookie = resposta.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");
  return { titular, cookie, email };
}

it("só a sessão titular confirma o link, mesmo em dois cliques", async () => {
  const a = await criarContaSintetica();
  const b = await criarContaSintetica();
  expect((await enviar(reenviar, {}, a.cookie, a.titular)).status).toBe(200);
  await montagem().assentarEntregas();
  const mensagem = montagem()
    .caixaDeEmail?.retirar(a.email)
    .find((m) => m.tipo === "confirmacao");
  if (mensagem?.tipo !== "confirmacao") throw new Error("Falta e-mail sintético.");
  const token = new URL(mensagem.link).hash.slice(1);
  const semSessao = await enviar(confirmar, { token });
  const outra = await enviar(confirmar, { token }, b.cookie, b.titular);
  expect(semSessao.status).toBe(400);
  expect(outra.status).toBe(400);
  expect(await semSessao.json()).toEqual(await outra.json());
  const respostas = await Promise.all([
    enviar(confirmar, { token }, a.cookie, a.titular),
    enviar(confirmar, { token }, a.cookie, a.titular),
  ]);
  expect(respostas.map((r) => r.status)).toEqual([200, 200]);
  const estados = await ambiente.comoAdmin<{ id: string; confirmado: boolean }>(
    'SELECT id, "emailVerified" AS confirmado FROM identity."user" WHERE id = ANY($1::uuid[])',
    [[a.titular, b.titular]],
  );
  expect(estados.find((estado) => estado.id === a.titular)?.confirmado).toBe(true);
  expect(estados.find((estado) => estado.id === b.titular)?.confirmado).toBe(false);
});

it.each([
  ["reenviar confirmação", "/api/reenviar-confirmacao", reenviar, {}],
  [
    "trocar e-mail",
    "/api/trocar-email",
    trocar,
    { email: "destino-sintetico@exemplo.invalid", senhaAtual: "trilha-sintetica-original" },
  ],
  [
    "trocar senha",
    "/api/trocar-senha",
    trocarSenha,
    { senhaAtual: "trilha-sintetica-original", senha: "outra-senha-sintetica" },
  ],
] as const)("%s não usa a conta de outra sessão", async (_nome, caminho, rota, corpo) => {
  const a = await criarContaSintetica();
  const b = await criarContaSintetica();
  const estado = () =>
    ambiente.comoAdmin('SELECT id, email, "emailVerified" FROM identity."user" WHERE id = $1', [
      b.titular,
    ]);
  const antes = await estado();
  const pedir = (conta: string) =>
    rota(
      new Request(`${ORIGEM}${caminho}`, {
        method: "POST",
        headers: {
          origin: ORIGEM,
          "content-type": "application/json",
          cookie: a.cookie,
          "x-app-account": conta,
        },
        body: JSON.stringify(corpo),
      }),
    );
  const alheia = await pedir(b.titular);
  const ausente = await pedir(ambiente.novoId());
  expect(alheia.status).toBe(ausente.status);
  expect(await alheia.json()).toEqual(await ausente.json());
  expect(await estado()).toEqual(antes);
});

it("troca exige senha e só aplica o novo endereço depois de confirmado", async () => {
  const antigo = `${crypto.randomUUID()}@exemplo.invalid`;
  const novo = `${crypto.randomUUID()}@exemplo.invalid`;
  const senha = "trilha-sintetica-original";
  const criada = await enviar(cadastrar, {
    nome: "Pessoa sintética",
    email: antigo,
    senha,
    fuso: "UTC",
    aceite: { privacidade: 1, termos: 1 },
  });
  expect(criada.status).toBe(200);
  const conta = (await criada.json()).data.conta as string;
  const cookie = criada.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");
  await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = true WHERE id = $1', [
    conta,
  ]);
  expect(
    (await enviar(trocar, { email: novo, senhaAtual: "senha-errada" }, cookie, conta)).status,
  ).toBe(403);
  expect((await enviar(trocar, { email: novo, senhaAtual: senha }, cookie, conta)).status).toBe(
    200,
  );
  const [antes] = await ambiente.comoAdmin<{ email: string }>(
    'SELECT email FROM identity."user" WHERE id = $1',
    [conta],
  );
  expect(antes?.email).toBe(antigo);
  expect((await enviar(reenviar, {}, cookie, conta)).status).toBe(200);
  await montagem().assentarEntregas();
  const mensagem = montagem()
    .caixaDeEmail?.retirar(novo)
    .find((m) => m.tipo === "troca");
  if (mensagem?.tipo !== "troca") throw new Error("Falta confirmação do endereço novo.");
  const token = new URL(mensagem.link).hash.slice(1);
  const confirmacoes = await Promise.all([
    enviar(confirmar, { token }, cookie, conta),
    enviar(confirmar, { token }, cookie, conta),
  ]);
  expect(confirmacoes.map((resposta) => resposta.status)).toEqual([200, 200]);
  expect((await enviar(confirmar, { token }, cookie, conta)).status).toBe(200);
  const [depois] = await ambiente.comoAdmin<{ email: string; verificado: boolean }>(
    'SELECT email, "emailVerified" AS verificado FROM identity."user" WHERE id = $1',
    [conta],
  );
  expect(depois).toEqual({ email: novo, verificado: true });
  await montagem().assentarEntregas();
  expect(
    montagem()
      .caixaDeEmail?.retirar(antigo)
      .some((m) => m.tipo === "email_trocado"),
  ).toBe(true);
});

it("pedido de troca responde igual para endereço livre ou ocupado", async () => {
  const senha = "trilha-sintetica-original";
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  const criada = await enviar(cadastrar, {
    nome: "Pessoa sintética",
    email,
    senha,
    fuso: "UTC",
    aceite: { privacidade: 1, termos: 1 },
  });
  const conta = (await criada.json()).data.conta as string;
  const cookie = criada.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");
  const ocupada = await ambiente.pessoa();
  const [perfil] = await ambiente.comoAdmin<{ email: string }>(
    'SELECT email FROM identity."user" WHERE id = $1',
    [ocupada.titular],
  );
  if (!perfil) throw new Error("Falta conta sintética.");
  const primeira = await enviar(trocar, { email: perfil.email, senhaAtual: senha }, cookie, conta);
  const segunda = await enviar(
    trocar,
    { email: `${crypto.randomUUID()}@exemplo.invalid`, senhaAtual: senha },
    cookie,
    conta,
  );
  expect([primeira.status, await primeira.json()]).toEqual([segunda.status, await segunda.json()]);
});

async function apiDaPessoa(conta: string, cookie: string, caminho: string, dados?: object) {
  const resposta = await montagem().api.tratar(
    new Request(`${ORIGEM}/api/v1/${caminho}`, {
      method: dados ? "POST" : "GET",
      headers: {
        cookie,
        "x-app-account": conta,
        ...(dados && { origin: ORIGEM, "content-type": "application/json" }),
      },
      ...(dados && { body: JSON.stringify(dados) }),
    }),
  );
  return { status: resposta.status, corpo: await resposta.json() };
}

async function criarTarefa(conta: string, cookie: string, titulo: string) {
  const resultado = await apiDaPessoa(conta, cookie, "comandos", {
    contract: "sync/v1",
    command: "criarTarefa",
    operation_id: crypto.randomUUID(),
    entity_id: crypto.randomUUID(),
    observed_version: null,
    after: null,
    created_at: new Date().toISOString(),
    changes: { title: { next: titulo }, description: { next: "" }, due_on: { next: null } },
  });
  expect(resultado.corpo.receipt.result).toBe("applied");
}

it("a disputa cria uma só conta vazia e conserva a conta e a sessão anteriores", async () => {
  const antiga = await criarContaSintetica();
  await criarTarefa(antiga.titular, antiga.cookie, "Registro anterior sintético");
  expect((await enviar(recuperar, { email: antiga.email })).status).toBe(200);
  const caixa: {
    mensagem:
      | ReturnType<NonNullable<ReturnType<typeof montagem>["caixaDeEmail"]>["retirar"]>[number]
      | undefined;
  } = { mensagem: undefined };
  await expect
    .poll(async () => {
      caixa.mensagem = montagem()
        .caixaDeEmail?.retirar(antiga.email)
        .find((m) => m.tipo === "disputa");
      return caixa.mensagem?.tipo;
    })
    .toBe("disputa");
  if (caixa.mensagem?.tipo !== "disputa") throw new Error("Falta link sintético de disputa.");
  const token = new URL(caixa.mensagem.link).hash.slice(1);
  const pedido = {
    token,
    nome: "Nova pessoa sintética",
    senha: "outra-trilha-sintetica",
    fuso: "UTC",
    aceite: { privacidade: 1, termos: 1 },
  };
  const respostas = await Promise.all([enviar(comecarOutra, pedido), enviar(comecarOutra, pedido)]);
  expect(respostas.map((r) => r.status).sort()).toEqual([200, 400]);
  const criada = respostas.find((r) => r.status === 200);
  if (!criada) throw new Error("Falta a nova conta.");
  const nova = (await criada.json()).data.conta as string;
  const cookie = criada.headers
    .getSetCookie()
    .map((item) => item.split(";")[0])
    .join("; ");
  expect(nova).not.toBe(antiga.titular);
  const antes = await apiDaPessoa(antiga.titular, antiga.cookie, "consultas/listaDeTarefas");
  const depois = await apiDaPessoa(nova, cookie, "consultas/listaDeTarefas");
  expect(JSON.stringify(antes.corpo)).toContain("Registro anterior sintético");
  expect(JSON.stringify(depois.corpo)).not.toContain("Registro anterior sintético");
  await criarTarefa(nova, cookie, "Registro novo sintético");
  expect(
    JSON.stringify(
      (await apiDaPessoa(antiga.titular, antiga.cookie, "consultas/listaDeTarefas")).corpo,
    ),
  ).not.toContain("Registro novo sintético");
  const credenciais = await ambiente.comoAdmin<{
    vinculada: boolean;
    provedor: string;
    tem_senha: boolean;
    tem_datas: boolean;
  }>(
    `SELECT "accountId" = "userId"::text AS vinculada, "providerId" AS provedor,
            password IS NOT NULL AS tem_senha, "createdAt" IS NOT NULL AND "updatedAt" IS NOT NULL AS tem_datas
       FROM identity.account WHERE "userId" = ANY($1::uuid[]) ORDER BY "userId"`,
    [[antiga.titular, nova]],
  );
  expect(credenciais).toEqual([
    { vinculada: true, provedor: "credential", tem_senha: true, tem_datas: true },
    { vinculada: true, provedor: "credential", tem_senha: true, tem_datas: true },
  ]);
  const entrada = await enviar(entrar, { email: antiga.email, senha: pedido.senha });
  expect(entrada.status).toBe(200);

  const substituto = `${crypto.randomUUID()}@exemplo.invalid`;
  expect(
    (
      await enviar(
        trocar,
        { email: substituto, senhaAtual: "trilha-sintetica-original" },
        antiga.cookie,
        antiga.titular,
      )
    ).status,
  ).toBe(200);
  expect((await enviar(reenviar, {}, antiga.cookie, antiga.titular)).status).toBe(200);
  const caixaSubstituta: { link: string } = { link: "" };
  await expect
    .poll(async () => {
      const confirmacao = montagem()
        .caixaDeEmail?.retirar(substituto)
        .find((m) => m.tipo === "troca");
      if (confirmacao?.tipo === "troca") caixaSubstituta.link = confirmacao.link;
      return Boolean(caixaSubstituta.link);
    })
    .toBe(true);
  expect(
    (
      await enviar(
        confirmar,
        { token: new URL(caixaSubstituta.link).hash.slice(1) },
        antiga.cookie,
        antiga.titular,
      )
    ).status,
  ).toBe(200);
  expect(
    await ambiente.comoAdmin("SELECT user_id FROM identity.separated_access WHERE user_id = $1", [
      antiga.titular,
    ]),
  ).toEqual([]);
});

it.each(["confirmado", "trocado"] as const)(
  "a disputa recusa link após endereço %s",
  async (mudanca) => {
    const antiga = await criarContaSintetica();
    const token = await montagem().identidade.disputa.emitir(
      antiga.email,
      montagem().relogio.agora(),
    );
    if (!token) throw new Error("Falta link de disputa.");
    if (mudanca === "confirmado") {
      await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = true WHERE id = $1', [
        antiga.titular,
      ]);
    } else {
      await ambiente.comoAdmin('UPDATE identity."user" SET email = $2 WHERE id = $1', [
        antiga.titular,
        `${crypto.randomUUID()}@exemplo.invalid`,
      ]);
    }
    const resposta = await enviar(comecarOutra, {
      token,
      nome: "Pessoa sintética",
      senha: "outra-trilha-sintetica",
      fuso: "UTC",
      aceite: { privacidade: 1, termos: 1 },
    });
    expect(resposta.status).toBe(400);
    const [marca] = await ambiente.comoAdmin(
      "SELECT user_id FROM identity.separated_access WHERE user_id = $1",
      [antiga.titular],
    );
    expect(marca).toBeUndefined();
  },
);

it("interrupção entre identidade e conta se retoma pelo cadastro comum", async () => {
  const antiga = await criarContaSintetica();
  const token = await montagem().identidade.disputa.emitir(
    antiga.email,
    montagem().relogio.agora(),
  );
  if (!token) throw new Error("Falta link de disputa.");
  const senha = "outra-trilha-sintetica";
  const identidade = await montagem().identidade.disputa.comecarOutra(
    { token, nome: "Pessoa sintética", senha, agora: montagem().relogio.agora() },
    () => null,
  );
  expect(identidade.situacao).toBe("criada");
  if (identidade.situacao !== "criada") throw new Error("Falta identidade sintética.");
  const antes = await ambiente.comoAdmin("SELECT owner_id FROM accounts WHERE owner_id = $1", [
    identidade.titular,
  ]);
  expect(antes).toEqual([]);
  const retomada = await enviar(cadastrar, {
    nome: "Pessoa sintética",
    email: antiga.email,
    senha,
    fuso: "UTC",
    aceite: { privacidade: 1, termos: 1 },
  });
  expect(retomada.status).toBe(200);
  expect((await retomada.json()).data.conta).toBe(identidade.titular);
  const antigaContinua = await ambiente.comoAdmin(
    "SELECT owner_id FROM accounts WHERE owner_id = $1",
    [antiga.titular],
  );
  expect(antigaContinua).toHaveLength(1);
});

it("confirmação, reenvio, troca e recuperação concorrentes não entram em impasse", async () => {
  const pessoa = await criarContaSintetica();
  const servico = montagem();
  const agora = servico.relogio.agora();
  const prova = await servico.identidade.confirmacaoDeEmail.emitir(pessoa.titular, agora);
  if (!prova) throw new Error("Falta a confirmação sintética.");
  const novo = `${crypto.randomUUID()}@exemplo.invalid`;
  await expect(
    Promise.all([
      servico.identidade.confirmacaoDeEmail.confirmar(
        pessoa.titular,
        { token: prova.token },
        agora,
      ),
      servico.identidade.confirmacaoDeEmail.emitir(pessoa.titular, agora),
      servico.identidade.trocarEmail(pessoa.titular, novo, "trilha-sintetica-original", agora),
      servico.identidade.disputa.emitir(pessoa.email, agora),
    ]),
  ).resolves.toHaveLength(4);
});

it("cotas de confirmação e disputa não bloqueiam uma à outra", async () => {
  const pessoa = await criarContaSintetica();
  const servico = montagem();
  const agora = servico.relogio.agora();
  for (let n = 0; n < 3; n++)
    await servico.identidade.confirmacaoDeEmail.emitir(pessoa.titular, agora);
  expect(await servico.identidade.disputa.emitir(pessoa.email, agora)).not.toBeNull();
  const outra = await criarContaSintetica();
  for (let n = 0; n < 3; n++)
    expect(await servico.identidade.disputa.emitir(outra.email, agora)).not.toBeNull();
  expect(await servico.identidade.confirmacaoDeEmail.emitir(outra.titular, agora)).not.toBeNull();
  const respostas = await Promise.all(
    Array.from({ length: 4 }, () => enviar(reenviar, {}, outra.cookie, outra.titular)),
  );
  expect(respostas.map((r) => r.status)).toEqual([200, 200, 200, 200]);
});

it("recusa endereço reservado no cadastro e na troca", async () => {
  const pessoa = await criarContaSintetica();
  const reservado = `${crypto.randomUUID()}@separada.invalid`;
  const cadastro = await enviar(cadastrar, {
    nome: "Pessoa sintética",
    email: reservado,
    senha: "trilha-sintetica-original",
    fuso: "UTC",
    aceite: { privacidade: 1, termos: 1 },
  });
  expect(cadastro.status).toBe(400);
  const troca = await enviar(
    trocar,
    { email: reservado, senhaAtual: "trilha-sintetica-original" },
    pessoa.cookie,
    pessoa.titular,
  );
  expect(troca.status).toBe(400);
});

it("orienta a retomada quando falha a criação da conta após a identidade", async () => {
  const antiga = await criarContaSintetica();
  const token = await montagem().identidade.disputa.emitir(
    antiga.email,
    montagem().relogio.agora(),
  );
  if (!token) throw new Error("Falta link sintético.");
  const registrar = vi.spyOn(console, "error").mockImplementation(() => {});
  await ambiente.comoAdmin(
    "CREATE FUNCTION public.falhar_conta_sintetica() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'MARCADOR PRIVADO'; END $$",
  );
  await ambiente.comoAdmin(
    "CREATE TRIGGER falhar_conta_sintetica BEFORE INSERT ON public.accounts FOR EACH ROW EXECUTE FUNCTION public.falhar_conta_sintetica()",
  );
  try {
    const resposta = await enviar(comecarOutra, {
      token,
      nome: "Pessoa sintética",
      senha: "outra-trilha-sintetica",
      fuso: "UTC",
      aceite: { privacidade: 1, termos: 1 },
    });
    expect(resposta.status).toBe(503);
    expect(JSON.stringify(await resposta.json())).toContain("entrar com o endereço e a senha");
    expect(JSON.stringify(registrar.mock.calls)).not.toContain(antiga.email);
    expect(JSON.stringify(registrar.mock.calls)).not.toContain("MARCADOR PRIVADO");
  } finally {
    await ambiente.comoAdmin("DROP TRIGGER falhar_conta_sintetica ON public.accounts");
    await ambiente.comoAdmin("DROP FUNCTION public.falhar_conta_sintetica()");
    registrar.mockRestore();
  }
  const resposta = await enviar(cadastrar, {
    nome: "Pessoa sintética",
    email: antiga.email,
    senha: "outra-trilha-sintetica",
    fuso: "UTC",
    aceite: { privacidade: 1, termos: 1 },
  });
  expect(resposta.status).toBe(200);
});

it("cadastro fechado recusa a disputa antes de separar a conta", async () => {
  const antiga = await criarContaSintetica();
  const token = await montagem().identidade.disputa.emitir(
    antiga.email,
    montagem().relogio.agora(),
  );
  if (!token) throw new Error("Falta link sintético.");
  const valorAnterior = process.env.CADASTRO_ABERTO;
  process.env.CADASTRO_ABERTO = "nao";
  try {
    const resposta = await enviar(comecarOutra, {
      token,
      nome: "Pessoa sintética",
      senha: "outra-trilha-sintetica",
      fuso: "UTC",
      aceite: { privacidade: 1, termos: 1 },
    });
    expect(resposta.status).toBe(404);
  } finally {
    if (valorAnterior === undefined) delete process.env.CADASTRO_ABERTO;
    else process.env.CADASTRO_ABERTO = valorAnterior;
  }
  const [pessoa] = await ambiente.comoAdmin<{ email: string }>(
    'SELECT email FROM identity."user" WHERE id = $1',
    [antiga.titular],
  );
  expect(pessoa?.email).toBe(antiga.email);
});

it("as três ações de e-mail exigem escrita e são reservadas ao aplicativo", async () => {
  const pessoa = await criarContaSintetica();
  const identidade = montagem().identidade;
  const sessao = {
    titular: identificador(pessoa.titular),
    canal: "mac" as const,
    cliente: "sintetico",
    capacidades: new Set(["conta.ler"]),
    doAplicativo: true,
  };
  const espiao = vi.spyOn(identidade, "sessaoDe").mockResolvedValue(sessao);
  try {
    for (const [rota, corpo] of [
      [confirmar, { codigo: "123456" }],
      [reenviar, {}],
      [trocar, { email: "novo@exemplo.invalid", senhaAtual: "trilha-sintetica-original" }],
    ] as const) {
      expect((await enviar(rota, corpo, pessoa.cookie, pessoa.titular)).status).toBe(400);
    }
    espiao.mockResolvedValue({
      ...sessao,
      capacidades: new Set(["conta.escrever"]),
      doAplicativo: false,
    });
    expect((await enviar(reenviar, {}, pessoa.cookie, pessoa.titular)).status).toBe(400);
  } finally {
    espiao.mockRestore();
  }
});

it("novo código não reinicia o limite por conta, mas o link ainda funciona", async () => {
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "nao");
  const pessoa = await criarContaSintetica();
  await montagem().assentarEntregas();
  const primeiro = await montagem().identidade.confirmacaoDeEmail.emitir(
    pessoa.titular,
    montagem().relogio.agora(),
  );
  if (!primeiro) throw new Error("Código sintético indisponível.");
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "sim");
  try {
    const errado = primeiro.codigo === "000000" ? "111111" : "000000";
    for (let indice = 0; indice < 5; indice++)
      expect(
        (await enviar(confirmar, { codigo: errado }, pessoa.cookie, pessoa.titular)).status,
      ).toBe(400);
    const outro = await montagem().identidade.confirmacaoDeEmail.emitir(
      pessoa.titular,
      montagem().relogio.agora(),
    );
    if (!outro) throw new Error("Outro código sintético indisponível.");
    expect(
      (await enviar(confirmar, { codigo: outro.codigo }, pessoa.cookie, pessoa.titular)).status,
    ).toBe(429);
    expect(
      (await enviar(confirmar, { token: outro.token }, pessoa.cookie, pessoa.titular)).status,
    ).toBe(200);
  } finally {
    vi.stubEnv("ABUSO_LIMITES_ATIVOS", "nao");
  }
});

it("após três disputas por endereço, não envia outra e mantém a mesma resposta", async () => {
  vi.stubEnv("ABUSO_LIMITES_ATIVOS", "nao");
  const pessoa = await criarContaSintetica();
  await montagem().assentarEntregas();
  montagem().caixaDeEmail?.retirar(pessoa.email);
  const respostas: string[] = [];
  for (let indice = 0; indice < 4; indice++) {
    const resposta = await enviar(recuperar, { email: pessoa.email });
    expect(resposta.status).toBe(200);
    respostas.push(await resposta.text());
    await montagem().assentarEntregas();
    const mensagens = montagem().caixaDeEmail?.retirar(pessoa.email) ?? [];
    expect(mensagens.map((mensagem) => mensagem.tipo)).toEqual(indice < 3 ? ["disputa"] : []);
  }
  expect(new Set(respostas).size).toBe(1);
});

it.each(["troca", "confirmacao", "disputa"] as const)(
  "%s trava a conta antes da credencial e do acesso",
  { timeout: 15_000 },
  async (tipo) => {
    const pessoa = await criarContaSintetica();
    await montagem().assentarEntregas();
    const servico = montagem();
    let executar: () => Promise<unknown>;
    if (tipo === "troca") {
      executar = () =>
        servico.identidade.trocarEmail(
          pessoa.titular,
          `${crypto.randomUUID()}@exemplo.invalid`,
          "trilha-sintetica-original",
          servico.relogio.agora(),
        );
    } else if (tipo === "confirmacao") {
      const prova = await servico.identidade.confirmacaoDeEmail.emitir(
        pessoa.titular,
        servico.relogio.agora(),
      );
      if (!prova) throw new Error("Confirmação sintética ausente.");
      executar = () =>
        servico.identidade.confirmacaoDeEmail.confirmar(
          pessoa.titular,
          { token: prova.token },
          servico.relogio.agora(),
        );
    } else {
      const token = await servico.identidade.disputa.emitir(pessoa.email, servico.relogio.agora());
      if (!token) throw new Error("Disputa sintética ausente.");
      executar = () =>
        servico.identidade.disputa.comecarOutra(
          {
            token,
            nome: "Outra pessoa sintética",
            senha: "outra-trilha-sintetica",
            agora: servico.relogio.agora(),
          },
          () => null,
        );
    }
    const trava = new pg.Client(ambiente.configuracao("app_migrator"));
    await trava.connect();
    let trabalho: Promise<unknown> | undefined;
    try {
      await trava.query("BEGIN");
      await trava.query("SELECT 1 FROM accounts WHERE owner_id = $1 FOR UPDATE", [pessoa.titular]);
      const {
        rows: [processo],
      } = await trava.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
      if (!processo) throw new Error("Processo sintético ausente.");
      trabalho = executar().then(
        (valor) => ({ valor }),
        (erro: unknown) => ({ erro }),
      );
      await vi.waitFor(
        async () => {
          const [linha] = await ambiente.comoAdmin<{ esperando: boolean }>(
            "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))) AS esperando",
            [processo.pid],
          );
          expect(linha?.esperando).toBe(true);
        },
        { timeout: 5_000 },
      );
      await trava.query('SELECT id FROM identity."user" WHERE id = $1 FOR UPDATE NOWAIT', [
        pessoa.titular,
      ]);
      await trava.query('SELECT id FROM identity.account WHERE "userId" = $1 FOR UPDATE NOWAIT', [
        pessoa.titular,
      ]);
      await trava.query("COMMIT");
      const resultado = await trabalho;
      if (tipo === "troca") expect(resultado).toEqual({ valor: "ok" });
      else if (tipo === "confirmacao") expect(resultado).toEqual({ valor: true });
      else expect(resultado).toMatchObject({ valor: { situacao: "criada" } });
    } finally {
      await trava.query("ROLLBACK").catch(() => {});
      await trava.end();
      await trabalho;
    }
  },
);
