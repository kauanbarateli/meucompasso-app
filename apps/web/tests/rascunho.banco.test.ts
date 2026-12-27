import { aceitar } from "@app/conta/servidor";
import { criarApiDeRascunhos } from "@app/servidor/rascunho";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
const textos = { termos: 1 };
const caminho = "/api/v1/rascunhos/chave";

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
  await aceitar(ambiente.banco, a.titular, textos);
  await aceitar(ambiente.banco, b.titular, textos);
});
afterAll(() => ambiente?.fechar());

const navegador1 = "a".repeat(43);
const navegador2 = "b".repeat(43);

function pedir(
  pessoa: Pessoa,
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
    expect(JSON.stringify(dados)).not.toContain(chave);
  });

  it("a exclusão da conta remove a chave", async () => {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textos);
    expect((await api().tratar(pedir(pessoa))).status).toBe(200);
    await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      sql`SELECT delete_current_account()`.execute(banco),
    );
    const linhas = await ambiente.comoAdmin<{ n: string }>(
      "SELECT count(*)::text AS n FROM draft_keys WHERE owner_id = $1",
      [pessoa.titular],
    );
    expect(linhas[0]?.n).toBe("0");
  });
});
