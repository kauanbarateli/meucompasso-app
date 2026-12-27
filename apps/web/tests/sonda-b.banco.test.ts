/**
 * REV-TB02-03 · sonda B. Copiar para apps/web/tests/.
 * Fronteira do acesso do Timbro, PKCE, troca de destinatário, encerramento e vazamento, com a
 * identidade montada como em servidor/montagem.ts. Só dados sintéticos.
 */
import { createHash, randomBytes } from "node:crypto";
import { fuso } from "@app/base/tempo";
import { criarApiDoTimbro } from "@app/reunioes/servidor";
import { type Api, criarApi } from "@app/servidor/api";
import { criarIdentidade, type Identidade } from "@app/servidor/identidade";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import exemplo from "../../../contracts/timbro/v1/transcricao.exemplo.json" with { type: "json" };
import { CAPACIDADES_DOS_APLICATIVOS, CLIENTES_NATIVOS_DELEGADOS } from "../servidor/aplicativos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

type Quem = { titular: string; cookie: string };
type Cliente = "timbro" | "app-mac";

const RETORNO = "http://127.0.0.1:43111/retorno";
const VERIFICADOR = randomBytes(48).toString("base64url");
const instalacaoNova = () => randomBytes(32).toString("base64url");

let ambiente: Ambiente;
let identidade: Identidade;
let api: Api;
let timbro: ReturnType<typeof criarApiDoTimbro>;
/** Tudo o que não pode aparecer em registro nem em corpo de erro. */
const segredos: string[] = [];
const impressos: string[] = [];
const recusas: string[] = [];

beforeAll(async () => {
  for (const nivel of ["log", "error", "warn"] as const)
    vi.spyOn(console, nivel).mockImplementation((...partes) => {
      impressos.push(partes.map(String).join(" "));
    });
  ambiente = await abrirAmbiente({
    conta: CONTA,
    modulos: MODULOS,
    capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
  });
  identidade = criarIdentidade({
    conexoes: ambiente.banco.conexoes,
    segredo: ambiente.fontes.chave,
    origem: ORIGEM,
    capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
    clientesNativosDelegados: CLIENTES_NATIVOS_DELEGADOS,
  });
  api = criarApi({ ...ambiente.fontes, sessoes: identidade });
  timbro = criarApiDoTimbro({ ...ambiente.fontes, sessoes: identidade });
});
afterAll(() => ambiente?.fechar());

const agora = () => ambiente.relogio.agora();
const parametros = (cliente: Cliente, troca: Record<string, string | null> = {}) => {
  const consulta = new URLSearchParams({
    response_type: "code",
    client_id: cliente,
    redirect_uri: RETORNO,
    scope: "openid offline_access",
    // Um estado por pedido: dois pedidos iguais no mesmo segundo teriam a mesma assinatura.
    state: randomBytes(16).toString("base64url"),
    code_challenge: createHash("sha256").update(VERIFICADOR).digest("base64url"),
    code_challenge_method: "S256",
  });
  for (const [nome, valor] of Object.entries(troca)) {
    if (valor === null) consulta.delete(nome);
    else consulta.set(nome, valor);
  }
  return consulta;
};
const autorizar = async (quem: Quem, consulta: URLSearchParams) => {
  const resposta = await identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/authorize?${consulta}`, { headers: { cookie: quem.cookie } }),
    agora(),
  );
  const destino = resposta.headers.get("location");
  return destino ? new URL(destino, ORIGEM) : null;
};
async function codigoDe(quem: Quem, cliente: Cliente = "timbro") {
  const pagina = await autorizar(quem, parametros(cliente));
  if (pagina?.pathname !== "/oauth/aceite") throw new Error("O pedido não chegou ao aceite.");
  const tela = await identidade.tratarAceite(new Request(pagina, { headers: { cookie: quem.cookie } }));
  const html = await tela.text();
  const assinatura = html.match(/name="permissoes_assinatura" value="([a-f0-9]+)"/)?.[1] ?? "";
  const aceite = await identidade.tratarAceite(
    new Request(pagina, {
      method: "POST",
      headers: { cookie: quem.cookie, origin: ORIGEM },
      body: new URLSearchParams({ aceitar: "sim", permissoes_assinatura: assinatura }),
    }),
  );
  expect(aceite.status).toBe(303);
  const codigo = new URL(aceite.headers.get("location") ?? "").searchParams.get("code") ?? "";
  segredos.push(codigo);
  return codigo;
}
async function pedirToken(corpo: Record<string, string>) {
  const resposta = await identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(corpo),
    }),
    agora(),
  );
  const texto = await resposta.text();
  if (!resposta.ok) recusas.push(texto);
  const dados = JSON.parse(texto) as Record<string, string>;
  if (resposta.ok) segredos.push(dados.access_token ?? "", dados.refresh_token ?? "");
  return {
    status: resposta.status,
    erro: dados.error,
    acesso: dados.access_token ?? "",
    renovacao: dados.refresh_token ?? "",
    aparelho: dados.device_id ?? "",
  };
}
const trocar = (codigo: string, instalacao: string, outros: Record<string, string> = {}) => {
  segredos.push(instalacao);
  return pedirToken({
    client_id: "timbro",
    grant_type: "authorization_code",
    code: codigo,
    redirect_uri: RETORNO,
    code_verifier: VERIFICADOR,
    installation_id: instalacao,
    device_name: "Aparelho sintético",
    app_version: "0.1.0",
    ...outros,
  });
};
const renovar = (renovacao: string, cliente: Cliente = "timbro") =>
  pedirToken({ client_id: cliente, grant_type: "refresh_token", refresh_token: renovacao });
async function parear(quem: Quem, instalacao = instalacaoNova(), cliente: Cliente = "timbro") {
  const par = await trocar(await codigoDe(quem, cliente), instalacao, { client_id: cliente });
  expect(par.status).toBe(200);
  return { ...par, instalacao };
}

const noTimbro = async (
  acesso: string,
  metodo: string,
  caminho: string,
  corpo?: BodyInit,
  com = timbro,
) => {
  const resposta = await com.tratar(
    new Request(`${ORIGEM}/api/v1/timbro/${caminho}`, {
      method: metodo,
      headers: {
        authorization: `Bearer ${acesso}`,
        "content-type": "application/json",
        "idempotency-key": ambiente.novoId(),
      },
      ...(corpo !== undefined && { body: corpo, duplex: "half" }),
    } as RequestInit),
  );
  const texto = await resposta.text();
  if (!resposta.ok) recusas.push(texto);
  return { status: resposta.status, corpo: JSON.parse(texto) };
};
const conta = (acesso: string, com = timbro) => noTimbro(acesso, "GET", "account", undefined, com);
async function preparar(acesso: string) {
  const dados = { ...exemplo, sessionId: ambiente.novoId(), publicationId: ambiente.novoId() };
  const autorizada = await noTimbro(
    acesso,
    "PUT",
    `publications/${dados.publicationId}`,
    JSON.stringify({ mode: "manual", sessionId: dados.sessionId, noticeVersion: "1" }),
  );
  expect(autorizada.status).toBe(200);
  return dados;
}
const enviar = (acesso: string, dados: Awaited<ReturnType<typeof preparar>>, noMeio?: () => Promise<unknown>) => {
  const bytes = new TextEncoder().encode(JSON.stringify(dados));
  let parte = 0;
  const corpo = new ReadableStream<Uint8Array>(
    {
      async pull(controle) {
        if (parte === 1) await noMeio?.();
        if (parte === 2) return controle.close();
        const meio = Math.ceil(bytes.length / 2);
        controle.enqueue(bytes.slice(parte * meio, (parte + 1) * meio));
        parte++;
      },
    },
    { highWaterMark: 0 },
  );
  return noTimbro(acesso, "PUT", `transcripts/${dados.sessionId}`, corpo);
};
const documentos = async (titular: string) =>
  (
    await ambiente.comoAdmin<{ total: number }>(
      "SELECT count(*)::int AS total FROM drive_transcripts WHERE owner_id = $1",
      [titular],
    )
  )[0]?.total;
const encerrar = (quem: Awaited<ReturnType<Ambiente["pessoa"]>>, aparelho: string) =>
  quem.comando("encerrarConexaoDeTranscricao", { changes: { device_id: { next: aparelho } } });

it("1 · o acesso do Timbro não abre nenhuma operação do produto", async () => {
  const pessoa = await ambiente.pessoa();
  const { acesso } = await parear(pessoa);
  const abertas: string[] = [];
  const cabecalhos = { authorization: `Bearer ${acesso}`, "content-type": "application/json" };
  for (const modulo of MODULOS) {
    for (const nome of Object.keys(modulo.consultas)) {
      const resposta = await api.tratar(
        new Request(`${ORIGEM}/api/v1/consultas/${nome}`, { headers: cabecalhos }),
      );
      if (![403, 404].includes(resposta.status)) abertas.push(`${nome} ${resposta.status}`);
    }
    for (const nome of Object.keys(modulo.comandos)) {
      const resposta = await api.tratar(
        new Request(`${ORIGEM}/api/v1/comandos`, {
          method: "POST",
          headers: cabecalhos,
          body: JSON.stringify(pessoa.envelope(nome)),
        }),
      );
      if (![400, 403].includes(resposta.status)) abertas.push(`${nome} ${resposta.status}`);
    }
  }
  expect(abertas).toEqual([]);
  const sessao = await identidade.sessaoDe(new Request(ORIGEM, { headers: cabecalhos }), agora());
  expect(sessao).toMatchObject({ canal: "timbro", cliente: "timbro", doAplicativo: false });
  expect([...(sessao?.capacidades as ReadonlySet<string>)].sort()).toEqual([
    "transcricoes.consultar",
    "transcricoes.publicar",
    "transcricoes.retirar",
  ]);
});

it.each([
  ["sem PKCE", { code_challenge: null, code_challenge_method: null }],
  ["com PKCE em texto aberto", { code_challenge: VERIFICADOR, code_challenge_method: "plain" }],
  ["com capacidade no escopo", { scope: "openid offline_access tarefas.ler" }],
  ["com e-mail no escopo", { scope: "openid email" }],
  ["com outro destinatário", { resource: "https://fora.exemplo.invalid" }],
  ["com retorno de fora", { redirect_uri: "https://fora.exemplo.invalid/retorno" }],
  ["com retorno em localhost", { redirect_uri: "http://localhost:43111/retorno" }],
  ["com outro caminho", { redirect_uri: "http://127.0.0.1:43111/outro" }],
  ["com pessoa no endereço", { redirect_uri: "http://x@127.0.0.1:43111/retorno" }],
])("2 · o pedido %s não chega ao aceite nem gera código", async (_, troca) => {
  const pessoa = await ambiente.pessoa();
  const destino = await autorizar(pessoa, parametros("timbro", troca));
  expect(destino?.pathname ?? "").not.toBe("/oauth/aceite");
  expect(destino?.searchParams.get("code") ?? null).toBeNull();
});

it("3 · o código só serve a quem pediu, uma vez", async () => {
  const pessoa = await ambiente.pessoa();
  const erradas: Record<string, string>[] = [
    { code_verifier: "w".repeat(64) },
    { client_id: "app-mac" },
    { redirect_uri: "http://127.0.0.1:43112/retorno" },
    { installation_id: "" },
  ];
  for (const errada of erradas) {
    const codigo = await codigoDe(pessoa);
    expect((await trocar(codigo, instalacaoNova(), errada)).status).toBe(400);
  }
  expect(await ambiente.comoAdmin("SELECT 1 FROM identity.device WHERE owner_id = $1", [pessoa.titular])).toEqual([]);
  const codigo = await codigoDe(pessoa);
  expect((await trocar(codigo, instalacaoNova())).status).toBe(200);
  expect((await trocar(codigo, instalacaoNova())).status).toBe(400);
});

it("4 · o acesso do Mac e o do Timbro não se substituem", async () => {
  const pessoa = await ambiente.pessoa();
  const mac = await parear(pessoa, instalacaoNova(), "app-mac");
  const par = await parear(pessoa);
  expect((await renovar(par.renovacao, "app-mac")).status).toBe(400);
  expect((await renovar(mac.renovacao, "timbro")).status).toBe(400);
  expect((await conta(mac.acesso)).status).toBe(403);
  const minhaConta = (acesso: string) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/minhaConta`, {
        headers: { authorization: `Bearer ${acesso}` },
      }),
    );
  expect((await minhaConta(par.acesso)).status).toBe(403);
  // Nenhuma das tentativas derrubou o aparelho certo.
  expect((await minhaConta(mac.acesso)).status).toBe(200);
  expect((await conta(par.acesso)).status).toBe(200);
});

it("5 · renovar junto do encerramento nunca devolve acesso que funcione", async () => {
  const pessoa = await ambiente.pessoa();
  for (let rodada = 0; rodada < 12; rodada++) {
    const par = await parear(pessoa);
    const [novo, fim] = await Promise.all([renovar(par.renovacao), encerrar(pessoa, par.aparelho)]);
    expect(fim.corpo.receipt.result).toBe("applied");
    expect((await conta(par.acesso)).status).toBe(401);
    if (novo.status === 200) {
      expect((await conta(novo.acesso)).status).toBe(401);
      expect((await renovar(novo.renovacao)).status).toBe(400);
    } else expect(novo.erro).toBe("invalid_grant");
    expect((await renovar(par.renovacao)).status).toBe(400);
  }
});

it("6 · reconectar pede outra autorização e não reanima nem derruba nada", async () => {
  const pessoa = await ambiente.pessoa();
  const antigo = await parear(pessoa);
  const aceitoAntes = await codigoDe(pessoa);
  await encerrar(pessoa, antigo.aparelho);
  expect((await trocar(aceitoAntes, antigo.instalacao)).status).toBe(400);
  const novo = await parear(pessoa, antigo.instalacao);
  expect(novo.aparelho).toBe(antigo.aparelho);
  expect((await conta(antigo.acesso)).status).toBe(401);
  expect((await renovar(antigo.renovacao)).status).toBe(400);
  expect((await conta(novo.acesso)).status).toBe(200);
});

it("7 · envio e encerramento juntos: ou grava antes, ou recusa; nunca depois", async () => {
  const pessoa = await ambiente.pessoa();
  const meio = await parear(pessoa);
  const dados = await preparar(meio.acesso);
  const cortado = await enviar(meio.acesso, dados, () => encerrar(pessoa, meio.aparelho));
  expect(cortado.status).toBe(401);
  expect(await documentos(pessoa.titular)).toBe(0);

  let gravados = 0;
  for (let rodada = 0; rodada < 12; rodada++) {
    const par = await parear(pessoa);
    const um = await preparar(par.acesso);
    const outro = await preparar(par.acesso);
    const [envio, fim] = await Promise.all([enviar(par.acesso, um), encerrar(pessoa, par.aparelho)]);
    expect(fim.corpo.receipt.result).toBe("applied");
    expect([200, 401]).toContain(envio.status);
    if (envio.status === 200) gravados++;
    expect(await documentos(pessoa.titular)).toBe(gravados);
    expect((await enviar(par.acesso, outro)).status).toBe(401);
    expect(await documentos(pessoa.titular)).toBe(gravados);
  }
});

it("8 · trocar a senha no meio do envio recusa o envio e a renovação", async () => {
  const email = `${randomBytes(8).toString("hex")}@exemplo.invalid`;
  const senha = randomBytes(12).toString("hex");
  const titular = await identidade.criarAcesso({ nome: "Pessoa Sintética", email, senha });
  await ambiente.banco.comoPessoa(titular, (banco) =>
    CONTA.criar(banco, { titular, fuso: fuso("America/Sao_Paulo") }, agora()),
  );
  const cookie = await identidade.entrar({ email, senha });
  const par = await parear({ titular, cookie });
  const dados = await preparar(par.acesso);
  const envio = await enviar(par.acesso, dados, async () => {
    const troca = await identidade.senhas.trocarSenha(
      new Request(`${ORIGEM}/api/trocar-senha`, { method: "POST", headers: { cookie, "x-app-account": titular } }),
      { senhaAtual: senha, senha: randomBytes(12).toString("hex"), agora: agora() },
      () => null,
    );
    expect(troca.situacao).toBe("trocada");
  });
  expect(envio.status).toBe(401);
  expect(await documentos(titular)).toBe(0);
  expect((await conta(par.acesso)).status).toBe(401);
  expect((await renovar(par.renovacao)).status).toBe(400);
});

it("9 · excluir a conta encerra o acesso, e o da outra conta continua", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const deA = await parear(a);
  const deB = await parear(b);
  await ambiente.banco.comoPessoa(a.titular, (banco) =>
    sql`SELECT delete_current_account()`.execute(banco),
  );
  expect((await conta(deA.acesso)).status).toBe(401);
  expect((await renovar(deA.renovacao)).status).toBe(400);
  expect((await conta(deB.acesso)).status).toBe(200);
});

it("10 · a consulta curta fala só da própria conta e não entrega o e-mail", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const deA = await parear(a);
  const deB = await parear(b);
  expect((await enviar(deB.acesso, await preparar(deB.acesso))).status).toBe(200);
  const curta = await conta(deA.acesso);
  expect(Object.keys(curta.corpo).sort()).toEqual([
    "acceptedContractVersions",
    "email",
    "lastReceivedAt",
    "name",
  ]);
  expect(curta.corpo.lastReceivedAt).toBeNull();
  expect((await conta(deB.acesso)).corpo.lastReceivedAt).not.toBeNull();
  const [perfil] = await ambiente.comoAdmin<{ email: string }>(
    'SELECT email FROM identity."user" WHERE id = $1',
    [a.titular],
  );
  const texto = JSON.stringify(curta.corpo);
  expect(texto).not.toContain(perfil?.email);
  expect(texto).not.toContain("exemplo.invalid");
  expect(texto).not.toContain(a.titular);
});

it("11 · com texto por aceitar, tudo responde 403 aceite_pendente, e a renovação segue", async () => {
  const pessoa = await ambiente.pessoa();
  const par = await parear(pessoa);
  const dados = await preparar(par.acesso);
  const fechada = criarApiDoTimbro({
    ...ambiente.fontes,
    sessoes: identidade,
    aceitesExigidos: { privacidade: 99 },
  });
  const respostas = [
    await conta(par.acesso, fechada),
    await noTimbro(par.acesso, "GET", `publications/${dados.publicationId}`, undefined, fechada),
    await noTimbro(par.acesso, "PUT", `transcripts/${dados.sessionId}`, JSON.stringify(dados), fechada),
  ];
  for (const { status, corpo } of respostas) {
    expect(status).toBe(403);
    expect(corpo.code).toBe("aceite_pendente");
  }
  expect((await renovar(par.renovacao)).status).toBe(200);
});

it("12 · nada do que foi emitido aparece em diagnóstico, registro ou recusa", () => {
  const saidas = [JSON.stringify(ambiente.diagnosticos), ...impressos, ...recusas].join("\n");
  const achados = segredos.filter((segredo) => segredo.length > 8 && saidas.includes(segredo));
  expect(segredos.length).toBeGreaterThan(20);
  expect(achados).toHaveLength(0);
  expect(saidas).not.toContain("@exemplo.invalid");
});
