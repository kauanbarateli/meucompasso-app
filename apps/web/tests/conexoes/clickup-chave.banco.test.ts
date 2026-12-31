/** Conectar o ClickUp com a chave da pessoa, com o transporte do ClickUp trocado por um sintético. */
import { randomBytes } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import { provedorDoClickUp } from "@app/conexoes/servidor";
import { criarSegredos, lerChaves } from "@app/servidor/segredos";
import { ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Bancada, montarBancada, type Pessoa } from "./apoio.ts";

const chaveDe = (conta: number, resto = "A") => `pk_${conta}_SINTETICA_FALSA_${resto}`;

let bancada: Bancada;
const segredos = criarSegredos(lerChaves(`1:${randomBytes(32).toString("base64")}`));

beforeAll(async () => {
  bancada = await montarBancada(segredos, [
    provedorDoClickUp(async (pedido) => {
      const chave = pedido.headers.get("authorization") ?? "";
      const conta = /^pk_(\d+)_/.exec(chave)?.[1];
      if (chave.includes("PROIBIDA")) return new Response("segredo do ClickUp", { status: 403 });
      if (!conta || chave.includes("RECUSADA"))
        return new Response("segredo do ClickUp", { status: 401 });
      return Response.json({ user: { id: Number(conta), username: `Conta ${conta}` } });
    }),
  ]);
});
afterAll(() => bancada.fechar());

async function colar(
  { titular, cookie }: Pessoa,
  chave: string,
  extras: { reconectar?: string; origem?: string; permissoes?: string[] } = {},
) {
  const resposta = await bancada.rotas.chave(
    new Request(`${ORIGEM}/api/conexoes/clickup/chave`, {
      method: "POST",
      headers: {
        cookie,
        origin: extras.origem ?? ORIGEM,
        "x-app-account": titular,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        chave,
        permissoes: extras.permissoes ?? ["consultar_tarefas"],
        reconectar: extras.reconectar,
      }),
    }),
    "clickup",
  );
  const texto = await resposta.text();
  const corpo = JSON.parse(texto) as {
    conexao?: string;
    rotulo?: string;
    error?: { code: string };
  };
  return { status: resposta.status, codigo: corpo.error?.code, ...corpo, texto };
}

const linhas = (tabela: string, { titular }: Pessoa) =>
  bancada.ambiente.comoAdmin(`SELECT * FROM ${tabela} WHERE owner_id = $1`, [titular]);

describe("chave do ClickUp", () => {
  it("a consulta diz que se conecta por chave e com quais permissões", async () => {
    const contas = await bancada.contas(await bancada.pessoa());

    expect(contas.servicos.find((item) => item.servico === "clickup")).toMatchObject({
      entrada: "chave",
      permissoes: [
        { id: "consultar_tarefas", nome: "Consultar tarefas atribuídas a mim" },
        { id: "alterar_tarefas", nome: "Alterar tarefas, com a sua confirmação" },
      ],
    });
  });

  it("conecta, e a chave não aparece em resposta, linha em claro nem registro", async () => {
    const pessoa = await bancada.pessoa();
    const fim = await colar(pessoa, `  ${chaveDe(11)} `);

    expect(fim).toMatchObject({ status: 200, rotulo: "Conta 11" });
    for (const visto of [
      fim.texto,
      JSON.stringify(await linhas("connections", pessoa)),
      // Cifrada: nem os bytes dela trazem a chave.
      (await linhas("connection_private.connection_secrets", pessoa))
        .map((linha) => (linha as { sealed: Buffer }).sealed.toString("latin1"))
        .join(""),
      JSON.stringify(await linhas("jobs", pessoa)),
      JSON.stringify(await bancada.contas(pessoa)),
      JSON.stringify(bancada.registros),
    ])
      expect(visto).not.toContain("SINTETICA_FALSA");
  });

  it("recusa com código e sem o texto do ClickUp", async () => {
    const pessoa = await bancada.pessoa();

    expect(await colar(pessoa, "nao-e-chave")).toMatchObject({
      status: 400,
      codigo: "chave_invalida",
    });
    const recusada = await colar(pessoa, "pk_1_RECUSADA_FALSA");
    expect(recusada.codigo).toBe("chave_recusada");
    expect(recusada.texto).not.toContain("segredo do ClickUp");
    expect((await colar(pessoa, chaveDe(1), { permissoes: ["outra"] })).codigo).toBe("invalido");
    expect((await colar(pessoa, chaveDe(1), { origem: "https://fora.invalid" })).status).toBe(403);
    expect(await linhas("connections", pessoa)).toEqual([]);
  });

  it("o 403 ao conferir tem código próprio, diferente de chave recusada", async () => {
    const fim = await colar(await bancada.pessoa(), "pk_1_PROIBIDA_FALSA");

    expect(fim).toMatchObject({ status: 403, codigo: "chave_sem_acesso" });
    expect(fim.texto).not.toContain("segredo do ClickUp");
  });

  it("depois de trocar a chave, a anterior não está mais no cofre", async () => {
    const pessoa = await bancada.pessoa();
    await colar(pessoa, chaveDe(51, "ANTIGA"));
    await colar(pessoa, chaveDe(51, "NOVA"));

    const guardados = (await linhas("connection_private.connection_secrets", pessoa)) as {
      id: Id;
    }[];
    const abertos = await bancada.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      Promise.all(guardados.map(({ id }) => segredos.ler(banco, pessoa.titular, id))),
    );
    expect(abertos).toEqual([expect.objectContaining({ acesso: chaveDe(51, "NOVA") })]);
  });

  it("trocar a chave mantém a conexão; chave de outra pessoa ao reconectar é recusada", async () => {
    const pessoa = await bancada.pessoa();
    const { conexao } = await colar(pessoa, chaveDe(21));

    expect((await colar(pessoa, chaveDe(21, "B"))).conexao).toBe(conexao);
    expect((await colar(pessoa, chaveDe(21, "C"), { reconectar: conexao as string })).conexao).toBe(
      conexao,
    );
    expect((await colar(pessoa, chaveDe(22), { reconectar: conexao as string })).codigo).toBe(
      "outra_conta",
    );
    expect(await linhas("connections", pessoa)).toHaveLength(1);
  });

  it("limita as contas e as tentativas", async () => {
    const pessoa = await bancada.pessoa();
    for (const conta of [31, 32, 33])
      expect((await colar(pessoa, chaveDe(conta))).status).toBe(200);
    expect((await colar(pessoa, chaveDe(34))).codigo).toBe("limite_de_contas");

    for (let i = 4; i < 10; i++) await colar(pessoa, "pk_1_RECUSADA_FALSA");
    expect(await colar(pessoa, chaveDe(31))).toMatchObject({
      status: 429,
      codigo: "muitas_tentativas",
    });
  });

  it("desconectar apaga na hora, sem revogação nem 'Desconectando'", async () => {
    const pessoa = await bancada.pessoa();
    const { conexao } = await colar(pessoa, chaveDe(41));
    const contas = await bancada.contas(pessoa);
    const versao = contas.conexoes.find((item) => item.id === conexao)?.version;

    const resposta = await bancada.api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: {
          cookie: pessoa.cookie,
          origin: ORIGEM,
          "x-app-account": pessoa.titular,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          contract: "sync/v1",
          operation_id: bancada.ambiente.novoId(),
          entity_id: conexao,
          command: "desconectarServico",
          after: null,
          observed_version: versao,
          created_at: bancada.ambiente.relogio.agora(),
          changes: { connected: { seen: true, next: false } },
        }),
      }),
    );

    expect(resposta.status).toBe(200);
    expect((await bancada.contas(pessoa)).conexoes).toEqual([]);
    for (const tabela of [
      "connections",
      "connection_permissions",
      "connection_private.connection_secrets",
      "connection_revocations",
    ])
      expect(await linhas(tabela, pessoa)).toEqual([]);
  });
});
