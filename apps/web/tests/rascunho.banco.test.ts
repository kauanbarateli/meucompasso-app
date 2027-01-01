import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { fuso, instante } from "@app/base/tempo";
import { aceitar } from "@app/conta/servidor";
import { criarApiDeRascunhos } from "@app/servidor/rascunho";
import {
  type Ambiente,
  abrirAmbiente,
  apagarLinhaDaConta,
  ORIGEM,
  type Pessoa,
} from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
const textos = { termos: 1 };
const caminho = "/api/v1/rascunhos/chave";

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.spyOn(console, "log").mockImplementation(() => {});
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
  await aceitar(ambiente.banco, a.titular, textos);
  await aceitar(ambiente.banco, b.titular, textos);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const navegador1 = "a".repeat(43);
const navegador2 = "b".repeat(43);

function pedir(
  pessoa: Pick<Pessoa, "cookie" | "cabecalhos">,
  alteracoes: Record<string, string> = {},
  navegador = navegador1,
  autorizar = true,
) {
  return new Request(`${ORIGEM}${caminho}`, {
    method: "POST",
    headers: {
      ...pessoa.cabecalhos,
      cookie: `${pessoa.cookie}; __Host-draft_browser=${navegador}`,
      origin: ORIGEM,
      "content-type": "application/json",
      ...alteracoes,
    },
    body: JSON.stringify({ autorizar }),
  });
}
function api() {
  return criarApiDeRascunhos({ ...ambiente.fontes, aceitesExigidos: textos });
}

describe("chave de rascunhos da sessão", () => {
  it("entrega sempre a mesma chave ao navegador autorizado, outra à outra conta e nunca usa cache", async () => {
    const primeira = await api().tratar(pedir(a));
    const outra = await api().tratar(pedir(b));
    const repetida = await api().tratar(pedir(a));
    expect([primeira.status, outra.status, repetida.status]).toEqual([200, 200, 200]);
    expect(primeira.headers.get("cache-control")).toBe("no-store");
    const chaveA = (await primeira.json()).data.chave as string;
    const chaveB = (await outra.json()).data.chave as string;
    expect(Buffer.from(chaveA, "base64")).toHaveLength(32);
    expect(chaveB).not.toBe(chaveA);
    const diagnosticos = JSON.stringify(ambiente.diagnosticos);
    expect(diagnosticos).not.toContain(chaveA);
    expect(diagnosticos).not.toContain(chaveB);
    expect(diagnosticos).not.toContain(a.titular);
    expect(diagnosticos).not.toContain(b.titular);
    expect((await repetida.json()).data.chave).toBe(chaveA);
    expect((await api().tratar(pedir(b, {}, navegador1, false))).status).toBe(200);
    const invisiveis = await ambiente.banco.comoPessoa(b.titular, (banco) =>
      sql<{
        n: string;
      }>`SELECT count(*)::text AS n FROM draft_keys WHERE owner_id = ${a.titular}`.execute(banco),
    );
    expect(invisiveis.rows[0]?.n).toBe("0");
  });

  it("a rota não entrega nem altera a chave de outra conta", async () => {
    const dono = await ambiente.pessoa();
    const outra = await ambiente.pessoa();
    await aceitar(ambiente.banco, dono.titular, textos);
    await aceitar(ambiente.banco, outra.titular, textos);
    vi.doMock("../servidor/montagem.ts", async (original) => ({
      ...(await original<typeof import("../servidor/montagem.ts")>()),
      montagem: () => ({ fontes: { ...ambiente.fontes, aceitesExigidos: textos } }),
    }));
    try {
      const { POST } = await import("../app/api/v1/rascunhos/chave/route.ts");
      expect((await POST(pedir(dono))).status).toBe(200);
      const estado = () =>
        ambiente.comoAdmin("SELECT * FROM draft_keys WHERE owner_id = $1", [dono.titular]);
      const antes = await estado();
      expect(antes.length).toBe(1);
      const alheia = await POST(pedir(outra, { "x-app-account": dono.titular }));
      const ausente = await POST(pedir(outra, { "x-app-account": ambiente.novoId() }));
      expect(alheia.status).toBe(ausente.status);
      expect(await alheia.json()).toEqual(await ausente.json());
      expect(await estado()).toEqual(antes);
    } finally {
      vi.doUnmock("../servidor/montagem.ts");
    }
  });

  it("renova a validade em cada entrega e separa o resumo entre contas", async () => {
    const pessoas = [await ambiente.pessoa(), await ambiente.pessoa()] as const;
    for (const pessoa of pessoas) await aceitar(ambiente.banco, pessoa.titular, textos);
    const inicio = Date.now();
    const em = (dias: number) =>
      criarApiDeRascunhos({
        ...ambiente.fontes,
        aceitesExigidos: textos,
        relogio: {
          ...ambiente.fontes.relogio,
          agora: () => instante(new Date(inicio + dias * 86_400_000).toISOString()),
        },
      });
    for (const pessoa of pessoas) {
      await ambiente.comoAdmin(
        `UPDATE identity."session" SET "expiresAt" = now() + interval '90 days' WHERE "userId" = $1`,
        [pessoa.titular],
      );
    }
    const primeira = (await (await em(0).tratar(pedir(pessoas[0]))).json()).data.chave;
    await em(0).tratar(pedir(pessoas[1]));
    for (const dia of [10, 20, 29, 31]) {
      const resposta = await em(dia).tratar(pedir(pessoas[0], {}, navegador1, false));
      expect(resposta.status).toBe(200);
      expect((await resposta.json()).data.chave).toBe(primeira);
    }
    const linhas = await ambiente.comoAdmin<{ browser_hash: string }>(
      "SELECT browser_hash FROM draft_keys WHERE owner_id = ANY($1::uuid[])",
      [pessoas.map((pessoa) => pessoa.titular)],
    );
    expect(linhas).toHaveLength(2);
    expect(linhas[0]?.browser_hash).not.toBe(linhas[1]?.browser_hash);
  });

  it("conserva a chave antiga ao atualizar o resumo do navegador", async () => {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textos);
    const anterior = randomBytes(32);
    const legado = createHash("sha256").update(navegador1).digest("base64url");
    await ambiente.comoAdmin(
      "INSERT INTO draft_keys (owner_id, browser_hash, key_bytes, trusted, expires_at) VALUES ($1, $2, $3, true, now() + interval '30 days')",
      [pessoa.titular, legado, anterior],
    );
    const resposta = await api().tratar(pedir(pessoa, {}, navegador1, false));
    expect((await resposta.json()).data.chave).toBe(anterior.toString("base64"));
    const linhas = await ambiente.comoAdmin<{ browser_hash: string }>(
      "SELECT browser_hash FROM draft_keys WHERE owner_id = $1",
      [pessoa.titular],
    );
    expect(linhas).toHaveLength(1);
    expect(linhas[0]?.browser_hash).not.toBe(legado);
  });

  it("a escolha nasce desligada para cada conta no mesmo navegador", async () => {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textos);
    const resposta = await api().tratar(pedir(pessoa, {}, navegador1, false));
    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toEqual({ data: { autorizado: false } });
    const linhas = await ambiente.comoAdmin<{ n: string }>(
      "SELECT count(*)::text AS n FROM draft_keys WHERE owner_id = $1",
      [pessoa.titular],
    );
    expect(linhas[0]?.n).toBe("0");
  });

  it("outra conta no mesmo navegador começa com a escolha desligada", async () => {
    const primeira = await ambiente.pessoa();
    const segunda = await ambiente.pessoa();
    await aceitar(ambiente.banco, primeira.titular, textos);
    await aceitar(ambiente.banco, segunda.titular, textos);
    expect((await api().tratar(pedir(primeira, {}, navegador1))).status).toBe(200);
    const resposta = await api().tratar(pedir(segunda, {}, navegador1, false));
    expect(await resposta.json()).toEqual({ data: { autorizado: false } });
    const linhas = await ambiente.comoAdmin<{ n: string }>(
      "SELECT count(*)::text AS n FROM draft_keys WHERE owner_id = $1",
      [segunda.titular],
    );
    expect(linhas[0]?.n).toBe("0");
  });

  it("a escolha e a chave vencidas não são devolvidas sem nova autorização", async () => {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textos);
    const anterior = (await (await api().tratar(pedir(pessoa))).json()).data.chave as string;
    await ambiente.comoAdmin(
      "UPDATE draft_keys SET expires_at = '2020-01-01T00:00:00Z' WHERE owner_id = $1",
      [pessoa.titular],
    );
    const consulta = await api().tratar(pedir(pessoa, {}, navegador1, false));
    expect(await consulta.json()).toEqual({ data: { autorizado: false } });
    const renovada = await api().tratar(pedir(pessoa, {}, navegador1, true));
    const dados = (await renovada.json()).data;
    expect(dados.autorizado).toBe(true);
    expect(dados.chave).not.toBe(anterior);
  });

  it("dois navegadores da mesma conta têm chaves e escolhas independentes", async () => {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textos);
    const primeira = await api().tratar(pedir(pessoa, {}, navegador1));
    const antes = await api().tratar(pedir(pessoa, {}, navegador2, false));
    expect(await antes.json()).toEqual({ data: { autorizado: false } });
    const segunda = await api().tratar(pedir(pessoa, {}, navegador2));
    const chave1 = (await primeira.json()).data.chave as string;
    const chave2 = (await segunda.json()).data.chave as string;
    expect(chave1).not.toBe(chave2);
    const linhas = await ambiente.comoAdmin<{ browser_hash: string }>(
      "SELECT browser_hash FROM draft_keys WHERE owner_id = $1",
      [pessoa.titular],
    );
    expect(linhas).toHaveLength(2);
    expect(JSON.stringify(linhas)).not.toContain(navegador1);
    expect(JSON.stringify(linhas)).not.toContain(navegador2);
  });

  it("gera cookie de navegador sem identificar a conta", async () => {
    const pedido = new Request(`${ORIGEM}${caminho}`, {
      method: "POST",
      headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ autorizar: false }),
    });
    const resposta = await api().tratar(pedido);
    expect(await resposta.json()).toEqual({ data: { autorizado: false } });
    const cookie = resposta.headers
      .getSetCookie()
      .find((valor) => valor.startsWith("__Host-draft_browser="));
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).not.toContain(a.titular);
  });

  it("duas requisições simultâneas da mesma conta recebem uma única chave", async () => {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textos);
    const respostas = await Promise.all([api().tratar(pedir(pessoa)), api().tratar(pedir(pessoa))]);
    expect(respostas.map((resposta) => resposta.status)).toEqual([200, 200]);
    const chaves = await Promise.all(
      respostas.map(async (resposta) => (await resposta.json()).data.chave),
    );
    expect(chaves[0]).toBe(chaves[1]);
  });

  it("recusa sessão ausente, origem estranha e conta de outra aba", async () => {
    const semSessao = await api().tratar(
      new Request(`${ORIGEM}${caminho}`, { method: "POST", headers: { origin: ORIGEM } }),
    );
    expect(semSessao.status).toBe(401);
    expect((await api().tratar(pedir(a, { origin: "https://exemplo.invalid" }))).status).toBe(403);
    expect((await api().tratar(pedir(b, { "x-app-account": a.titular }))).status).toBe(401);
  });

  it("recusa acesso que não é da sessão web do aplicativo", async () => {
    const pedido = pedir(a);
    const sessao = await ambiente.identidade.sessaoDe(pedido, ambiente.relogio.agora());
    expect(sessao).not.toBeNull();
    const rota = criarApiDeRascunhos({
      ...ambiente.fontes,
      aceitesExigidos: textos,
      sessoes: { sessaoDe: async () => (sessao ? { ...sessao, doAplicativo: false } : null) },
    });
    expect((await rota.tratar(pedido)).status).toBe(403);
  });

  it("não fornece chave antes do aceite dos textos", async () => {
    const semAceite = await ambiente.pessoa();
    const resposta = await api().tratar(pedir(semAceite));
    expect(resposta.status).toBe(403);
    expect((await resposta.json()).error.code).toBe("aceite_pendente");
    const linhas = await ambiente.comoAdmin<{ n: string }>(
      "SELECT count(*)::text AS n FROM draft_keys WHERE owner_id = $1",
      [semAceite.titular],
    );
    expect(linhas[0]?.n).toBe("0");
  });

  it("a exportação não inclui a chave técnica", async () => {
    const resposta = await api().tratar(pedir(a));
    const chave = (await resposta.json()).data.chave as string;
    const dados = await ambiente.banco.comoPessoa(a.titular, (banco) =>
      CONTA.dadosDaConta.exportar({ banco, titular: a.titular } as never),
    );
    expect(dados).not.toHaveProperty("rascunhos_configurados");
    expect(JSON.stringify(dados)).not.toContain("key_bytes");
    expect(JSON.stringify(dados)).not.toContain(chave);
  });

  it("sair sem JavaScript troca só a chave deste navegador e conserva a escolha", async () => {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textos);
    const primeira = await api().tratar(pedir(pessoa, {}, navegador1));
    const segunda = await api().tratar(pedir(pessoa, {}, navegador2));
    const chave1 = (await primeira.json()).data.chave as string;
    const chave2 = (await segunda.json()).data.chave as string;
    const { POST: sair } = await import("../app/api/sair/route.ts");
    const resposta = await sair(
      new Request(`${ORIGEM}/api/sair`, {
        method: "POST",
        headers: {
          origin: ORIGEM,
          cookie: `${pessoa.cookie}; __Host-draft_browser=${navegador1}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ conta: pessoa.titular }),
      }),
    );
    expect(resposta.status).toBe(303);
    const hash = (valor: string) =>
      createHash("sha256").update(pessoa.titular).update("\0").update(valor).digest("base64url");
    const linhas = await ambiente.comoAdmin<{
      browser_hash: string;
      key_bytes: Buffer;
      trusted: boolean;
    }>("SELECT browser_hash, key_bytes, trusted FROM draft_keys WHERE owner_id = $1", [
      pessoa.titular,
    ]);
    const atual1 = linhas.find((linha) => linha.browser_hash === hash(navegador1));
    const atual2 = linhas.find((linha) => linha.browser_hash === hash(navegador2));
    expect(atual1?.trusted).toBe(true);
    expect(atual1?.key_bytes.toString("base64")).not.toBe(chave1);
    expect(atual2?.key_bytes.toString("base64")).toBe(chave2);
    const iv = Buffer.alloc(12, 1);
    const cifrador = createCipheriv("aes-256-gcm", Buffer.from(chave1, "base64"), iv);
    const cifrado = Buffer.concat([cifrador.update("Texto sintético antigo"), cifrador.final()]);
    const tag = cifrador.getAuthTag();
    const novaChave = atual1?.key_bytes;
    expect(novaChave).toBeDefined();
    const tentarAbrir = () => {
      const decifrador = createDecipheriv("aes-256-gcm", novaChave as Buffer, iv);
      decifrador.setAuthTag(tag);
      return Buffer.concat([decifrador.update(cifrado), decifrador.final()]);
    };
    expect(tentarAbrir).toThrow();
    expect(await ambiente.identidade.sessaoDe(pedir(pessoa), ambiente.relogio.agora())).toBeNull();
  });

  it("após sair sem JavaScript a mesma pessoa conserva a escolha e recebe outra chave", async () => {
    const email = `${randomBytes(8).toString("hex")}@exemplo.invalid`;
    const senha = "Senha sintética inicial 123!";
    const titular = await ambiente.identidade.criarAcesso({
      nome: "Pessoa sintética",
      email,
      senha,
    });
    await ambiente.banco.comoPessoa(titular, (banco) =>
      CONTA.criar(banco, { titular, fuso: fuso("UTC") }, ambiente.relogio.agora()),
    );
    await aceitar(ambiente.banco, titular, textos);
    const cookie = await ambiente.identidade.entrar({ email, senha });
    const pessoa = { cookie, cabecalhos: { cookie, "x-app-account": titular as string } };
    const chaveAnterior = (await (await api().tratar(pedir(pessoa))).json()).data.chave as string;
    const { POST: sair } = await import("../app/api/sair/route.ts");
    const saida = await sair(
      new Request(`${ORIGEM}/api/sair`, {
        method: "POST",
        headers: {
          origin: ORIGEM,
          cookie: `${cookie}; __Host-draft_browser=${navegador1}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ conta: titular }),
      }),
    );
    expect(saida.status).toBe(303);
    const novoCookie = await ambiente.identidade.entrar({ email, senha });
    const nova = {
      cookie: novoCookie,
      cabecalhos: { cookie: novoCookie, "x-app-account": titular as string },
    };
    const resposta = await api().tratar(pedir(nova, {}, navegador1, false));
    const dados = (await resposta.json()).data;
    expect(dados.autorizado).toBe(true);
    expect(dados.chave).not.toBe(chaveAnterior);
  });

  it("se falhar a troca da chave, a saída não encerra a sessão", async () => {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textos);
    await api().tratar(pedir(pessoa));
    await ambiente.comoAdmin(
      `CREATE FUNCTION rejeitar_rotacao_rascunho() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'falha sintética'; END $$`,
    );
    await ambiente.comoAdmin(
      `CREATE TRIGGER recusar_rotacao_rascunho BEFORE UPDATE ON draft_keys FOR EACH ROW EXECUTE FUNCTION rejeitar_rotacao_rascunho()`,
    );
    try {
      const { POST: sair } = await import("../app/api/sair/route.ts");
      const resposta = await sair(
        new Request(`${ORIGEM}/api/sair`, {
          method: "POST",
          headers: {
            origin: ORIGEM,
            cookie: `${pessoa.cookie}; __Host-draft_browser=${navegador1}`,
            "content-type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({ conta: pessoa.titular }),
        }),
      );
      expect(resposta.status).toBe(503);
      expect(await resposta.text()).toContain("Não foi possível sair.");
      expect(
        await ambiente.identidade.sessaoDe(pedir(pessoa), ambiente.relogio.agora()),
      ).not.toBeNull();
    } finally {
      await ambiente.comoAdmin("DROP TRIGGER recusar_rotacao_rascunho ON draft_keys");
      await ambiente.comoAdmin("DROP FUNCTION rejeitar_rotacao_rascunho()");
    }
  });

  it("sair sem o cookie do navegador encerra a sessão e não altera outras chaves", async () => {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textos);
    const primeira = await api().tratar(pedir(pessoa, {}, navegador1));
    const segunda = await api().tratar(pedir(pessoa, {}, navegador2));
    const chaves = [(await primeira.json()).data.chave, (await segunda.json()).data.chave].sort();
    const { POST: sair } = await import("../app/api/sair/route.ts");
    const resposta = await sair(
      new Request(`${ORIGEM}/api/sair`, {
        method: "POST",
        headers: {
          origin: ORIGEM,
          cookie: pessoa.cookie,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ conta: pessoa.titular }),
      }),
    );
    expect(resposta.status).toBe(303);
    expect(await ambiente.identidade.sessaoDe(pedir(pessoa), ambiente.relogio.agora())).toBeNull();
    const linhas = await ambiente.comoAdmin<{ key_bytes: Buffer; trusted: boolean }>(
      "SELECT key_bytes, trusted FROM draft_keys WHERE owner_id = $1",
      [pessoa.titular],
    );
    expect(linhas.every((linha) => linha.trusted)).toBe(true);
    expect(linhas.map((linha) => linha.key_bytes.toString("base64")).sort()).toEqual(chaves);
  });

  it("sessão vencida não troca a chave nem revoga a escolha", async () => {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textos);
    const chave = (await (await api().tratar(pedir(pessoa))).json()).data.chave as string;
    await ambiente.comoAdmin(
      `UPDATE identity."session" SET "expiresAt" = now() - interval '1 day' WHERE "userId" = $1`,
      [pessoa.titular],
    );
    const { POST: sair } = await import("../app/api/sair/route.ts");
    const resposta = await sair(
      new Request(`${ORIGEM}/api/sair`, {
        method: "POST",
        headers: {
          origin: ORIGEM,
          cookie: `${pessoa.cookie}; __Host-draft_browser=${navegador1}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ conta: pessoa.titular }),
      }),
    );
    expect(resposta.status).toBe(401);
    const linhas = await ambiente.comoAdmin<{ key_bytes: Buffer; trusted: boolean }>(
      "SELECT key_bytes, trusted FROM draft_keys WHERE owner_id = $1",
      [pessoa.titular],
    );
    expect(linhas[0]?.trusted).toBe(true);
    expect(linhas[0]?.key_bytes.toString("base64")).toBe(chave);
  });

  it("após sessão vencida, a mesma pessoa recupera a chave no mesmo navegador", async () => {
    const email = `${randomBytes(8).toString("hex")}@exemplo.invalid`;
    const senha = "Senha sintética inicial 123!";
    const titular = await ambiente.identidade.criarAcesso({
      nome: "Pessoa sintética",
      email,
      senha,
    });
    await ambiente.banco.comoPessoa(titular, (banco) =>
      CONTA.criar(banco, { titular, fuso: fuso("UTC") }, ambiente.relogio.agora()),
    );
    await aceitar(ambiente.banco, titular, textos);
    const primeiroCookie = await ambiente.identidade.entrar({ email, senha });
    const primeira = {
      cookie: primeiroCookie,
      cabecalhos: { cookie: primeiroCookie, "x-app-account": titular as string },
    };
    const chave = (await (await api().tratar(pedir(primeira))).json()).data.chave as string;
    await ambiente.comoAdmin(
      `UPDATE identity."session" SET "expiresAt" = now() - interval '1 day' WHERE "userId" = $1`,
      [titular],
    );
    expect((await api().tratar(pedir(primeira, {}, navegador1, false))).status).toBe(401);
    const novoCookie = await ambiente.identidade.entrar({ email, senha });
    const nova = {
      cookie: novoCookie,
      cabecalhos: { cookie: novoCookie, "x-app-account": titular as string },
    };
    const resposta = await api().tratar(pedir(nova, {}, navegador1, false));
    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toEqual({ data: { autorizado: true, chave } });
  });

  it("trocar senha muda a chave de todos os navegadores da conta", async () => {
    const email = `${randomBytes(8).toString("hex")}@exemplo.invalid`;
    const senha = "Senha sintética inicial 123!";
    const titular = await ambiente.identidade.criarAcesso({
      nome: "Pessoa sintética",
      email,
      senha,
    });
    await ambiente.banco.comoPessoa(titular, (banco) =>
      CONTA.criar(banco, { titular, fuso: fuso("UTC") }, ambiente.relogio.agora()),
    );
    await aceitar(ambiente.banco, titular, textos);
    const cookie = await ambiente.identidade.entrar({ email, senha });
    const pessoa = { titular, cookie, cabecalhos: { cookie, "x-app-account": titular as string } };
    const chave1 = (await (await api().tratar(pedir(pessoa, {}, navegador1))).json()).data
      .chave as string;
    const chave2 = (await (await api().tratar(pedir(pessoa, {}, navegador2))).json()).data
      .chave as string;
    const trocada = await ambiente.identidade.senhas.trocarSenha(
      pedir(pessoa),
      { senhaAtual: senha, senha: "Outra senha sintética 456!", agora: ambiente.relogio.agora() },
      () => null,
    );
    expect(trocada.situacao).toBe("trocada");
    const linhas = await ambiente.comoAdmin<{ key_bytes: Buffer; trusted: boolean }>(
      "SELECT key_bytes, trusted FROM draft_keys WHERE owner_id = $1",
      [titular],
    );
    expect(linhas).toHaveLength(2);
    expect(linhas.every((linha) => linha.trusted)).toBe(true);
    expect(linhas.map((linha) => linha.key_bytes.toString("base64"))).not.toContain(chave1);
    expect(linhas.map((linha) => linha.key_bytes.toString("base64"))).not.toContain(chave2);
    expect(new Set(linhas.map((linha) => linha.key_bytes.toString("base64"))).size).toBe(2);
  });

  it("recuperar a senha também troca as chaves de todos os navegadores", async () => {
    const email = `${randomBytes(8).toString("hex")}@exemplo.invalid`;
    const senha = "Senha sintética inicial 123!";
    const titular = await ambiente.identidade.criarAcesso({
      nome: "Pessoa sintética",
      email,
      senha,
    });
    await ambiente.banco.comoPessoa(titular, (banco) =>
      CONTA.criar(banco, { titular, fuso: fuso("UTC") }, ambiente.relogio.agora()),
    );
    await aceitar(ambiente.banco, titular, textos);
    await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = true WHERE id = $1', [
      titular,
    ]);
    const cookie = await ambiente.identidade.entrar({ email, senha });
    const pessoa = { titular, cookie, cabecalhos: { cookie, "x-app-account": titular as string } };
    const chave1 = (await (await api().tratar(pedir(pessoa, {}, navegador1))).json()).data
      .chave as string;
    const chave2 = (await (await api().tratar(pedir(pessoa, {}, navegador2))).json()).data
      .chave as string;
    const agora = instante(new Date().toISOString());
    const token = await ambiente.identidade.senhas.emitirRecuperacao(email, agora, 3600);
    if (!token) throw new Error("Falta o link sintético de recuperação.");
    expect(
      (
        await ambiente.identidade.senhas.redefinirSenha(
          { token, senha: "Outra senha sintética 456!", agora },
          () => null,
        )
      ).situacao,
    ).toBe("trocada");
    const linhas = await ambiente.comoAdmin<{ key_bytes: Buffer; trusted: boolean }>(
      "SELECT key_bytes, trusted FROM draft_keys WHERE owner_id = $1",
      [titular],
    );
    expect(linhas).toHaveLength(2);
    expect(linhas.every((linha) => linha.trusted)).toBe(true);
    expect(linhas.map((linha) => linha.key_bytes.toString("base64"))).not.toContain(chave1);
    expect(linhas.map((linha) => linha.key_bytes.toString("base64"))).not.toContain(chave2);
    expect(new Set(linhas.map((linha) => linha.key_bytes.toString("base64"))).size).toBe(2);
  });

  it("falha ao trocar uma chave desfaz a troca da senha e conserva a sessão", async () => {
    const email = `${randomBytes(8).toString("hex")}@exemplo.invalid`;
    const senha = "Senha sintética inicial 123!";
    const titular = await ambiente.identidade.criarAcesso({
      nome: "Pessoa sintética",
      email,
      senha,
    });
    await ambiente.banco.comoPessoa(titular, (banco) =>
      CONTA.criar(banco, { titular, fuso: fuso("UTC") }, ambiente.relogio.agora()),
    );
    await aceitar(ambiente.banco, titular, textos);
    const cookie = await ambiente.identidade.entrar({ email, senha });
    const pessoa = { titular, cookie, cabecalhos: { cookie, "x-app-account": titular as string } };
    const chave = (await (await api().tratar(pedir(pessoa))).json()).data.chave as string;
    await ambiente.comoAdmin(
      `CREATE FUNCTION rejeitar_rotacao_senha() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'falha sintética'; END $$`,
    );
    await ambiente.comoAdmin(
      `CREATE TRIGGER recusar_rotacao_senha BEFORE UPDATE ON draft_keys FOR EACH ROW EXECUTE FUNCTION rejeitar_rotacao_senha()`,
    );
    try {
      await expect(
        ambiente.identidade.senhas.trocarSenha(
          pedir(pessoa),
          {
            senhaAtual: senha,
            senha: "Outra senha sintética 456!",
            agora: ambiente.relogio.agora(),
          },
          () => null,
        ),
      ).rejects.toThrow();
      expect(
        await ambiente.identidade.sessaoDe(pedir(pessoa), ambiente.relogio.agora()),
      ).not.toBeNull();
      expect(await ambiente.identidade.abrirSessao({ email, senha })).not.toBeNull();
      const linhas = await ambiente.comoAdmin<{ key_bytes: Buffer }>(
        "SELECT key_bytes FROM draft_keys WHERE owner_id = $1",
        [titular],
      );
      expect(linhas[0]?.key_bytes.toString("base64")).toBe(chave);
    } finally {
      await ambiente.comoAdmin("DROP TRIGGER recusar_rotacao_senha ON draft_keys");
      await ambiente.comoAdmin("DROP FUNCTION rejeitar_rotacao_senha()");
    }
  });

  it("a exclusão da conta remove a chave", async () => {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textos);
    expect((await api().tratar(pedir(pessoa))).status).toBe(200);
    await apagarLinhaDaConta(ambiente.banco, pessoa.titular);
    const linhas = await ambiente.comoAdmin<{ n: string }>(
      "SELECT count(*)::text AS n FROM draft_keys WHERE owner_id = $1",
      [pessoa.titular],
    );
    expect(linhas[0]?.n).toBe("0");
  });
});
