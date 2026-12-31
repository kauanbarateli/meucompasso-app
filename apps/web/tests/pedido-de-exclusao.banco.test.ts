/**
 * O pedido de exclusão: só com onde anotar, com aviso por e-mail que não o impede, e sem deixar
 * de fora quem esqueceu a senha. As datas só mudam pelas funções (LG-02, ADR 0070).
 */
import { fuso } from "@app/base/tempo";
import { type MensagemDeEmail, simularEnvioDeEmail } from "@app/conectores/email";
import { criarCorreio } from "@app/servidor/email";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { sql } from "kysely";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { dataPorExtenso } from "../servidor/data-por-extenso.ts";
import { criarApiDaExclusao } from "../servidor/exclusao.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { registroDeExclusoesDoAmbiente } from "../servidor/registro-de-exclusoes.ts";
import { secoesDisponiveis } from "../telas/painel.ts";

let cookieDaPagina = "";
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ cookie: cookieDaPagina }),
}));

const SENHA = "Uma senha sintética longa para esta prova";
const NOVA = "Outra senha sintética, ainda mais longa";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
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

async function comSenha(nome: string) {
  const email = `${nome}@exemplo.invalid`;
  const titular = await ambiente.identidade.criarAcesso({ nome: "Sintética", email, senha: SENHA });
  await ambiente.banco.comoPessoa(titular, (banco) =>
    CONTA.criar(banco, { titular, fuso: fuso("America/Fortaleza") }, ambiente.relogio.agora()),
  );
  await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = true WHERE id = $1', [
    titular,
  ]);
  return { titular, email };
}

function api(extra: Partial<Parameters<typeof criarApiDaExclusao>[0]> = {}) {
  return criarApiDaExclusao({
    banco: ambiente.banco,
    identidade: ambiente.identidade,
    relogio: ambiente.relogio,
    origem: ORIGEM,
    aceite: ambiente.fontes,
    exclusaoDisponivel: true,
    ...extra,
  });
}

const chamar = (
  tratar: ReturnType<typeof api>,
  metodo: "POST" | "DELETE",
  conta: string,
  cookie: string,
  senha = SENHA,
) =>
  tratar(
    new Request(`${ORIGEM}/api/exclusao`, {
      method: metodo,
      headers: {
        cookie,
        origin: ORIGEM,
        "x-app-account": conta,
        "content-type": "application/json",
      },
      ...(metodo === "POST" && { body: JSON.stringify({ senha }) }),
    }),
  );

const marcas = (titular: string) =>
  ambiente.comoAdmin<{ pedido: boolean }>(
    "SELECT deletion_requested_at IS NOT NULL AS pedido FROM accounts WHERE owner_id = $1",
    [titular],
  );

it("o registro em arquivo só vale em endereço local, e sem configuração não há registro", () => {
  const com = { EXCLUSOES_ARQUIVO: "exclusoes.jsonl", NODE_ENV: "production" };
  expect(registroDeExclusoesDoAmbiente(com, "http://localhost:3227")).toBeDefined();
  expect(() => registroDeExclusoesDoAmbiente(com, "https://exemplo.invalid")).toThrow("local");
  for (const NODE_ENV of ["production", "development"])
    expect(registroDeExclusoesDoAmbiente({ NODE_ENV }, "http://localhost:3227")).toBeUndefined();
});

it.each(["POST", "DELETE"] as const)(
  "a rota de exclusão %s não age sobre a conta de outra sessão",
  async (metodo) => {
    const a = await ambiente.pessoa();
    const b = await ambiente.pessoa();
    const rota = await import("../app/api/exclusao/route.ts");
    const antes = { a: await marcas(a.titular), b: await marcas(b.titular) };
    const pedir = (titular: string) =>
      rota[metodo](
        new Request(`${ORIGEM}/api/exclusao`, {
          method: metodo,
          headers: {
            cookie: a.cookie,
            origin: ORIGEM,
            "x-app-account": titular,
            "content-type": "application/json",
          },
          ...(metodo === "POST" && { body: JSON.stringify({ senha: SENHA }) }),
        }),
      );
    const alheia = await pedir(b.titular);
    const ausente = await pedir(ambiente.novoId());
    expect(alheia.status).toBe(ausente.status);
    expect(await alheia.text()).toBe(await ausente.text());
    expect({ a: await marcas(a.titular), b: await marcas(b.titular) }).toEqual(antes);
  },
);

it("sem registro configurado, o pedido é recusado e a conta segue ativa", async () => {
  const { titular, email } = await comSenha("sem-registro");
  const cookie = await ambiente.identidade.entrar({ email, senha: SENHA });
  const resposta = await chamar(api({ exclusaoDisponivel: false }), "POST", titular, cookie);
  expect(resposta.status).toBe(409);
  expect((await resposta.json()).error.code).toBe("exclusao_indisponivel");
  expect(await marcas(titular)).toEqual([{ pedido: false }]);
});

it("o pedido avisa por e-mail com a data e o caminho, e o correio que falha não o impede", async () => {
  const { titular, email } = await comSenha("com-aviso");
  const cookie = await ambiente.identidade.entrar({ email, senha: SENHA });
  const enviadas: MensagemDeEmail[] = [];
  const enviarEmail = async (mensagem: MensagemDeEmail) => {
    enviadas.push(mensagem);
    throw new Error("correio fora do ar");
  };
  expect((await chamar(api({ enviarEmail }), "POST", titular, cookie)).status).toBe(200);
  expect(await marcas(titular)).toEqual([{ pedido: true }]);
  expect(enviadas).toEqual([
    expect.objectContaining({
      tipo: "exclusao",
      para: email,
      conta: titular,
      link: `${ORIGEM}/conta-suspensa`,
    }),
  ]);
  const [conta] = await ambiente.comoAdmin<{ deletion_due_at: Date }>(
    "SELECT deletion_due_at FROM accounts WHERE owner_id = $1",
    [titular],
  );
  const data = dataPorExtenso(
    (conta as { deletion_due_at: Date }).deletion_due_at,
    "America/Fortaleza",
  );
  expect(enviadas[0]?.texto).toContain(data);
  // Trocar a senha é recusado na espera: o caminho é recuperar.
  expect(enviadas[0]?.texto).toContain("peça a recuperação da senha");
  expect(enviadas[0]?.texto).not.toContain("troque a senha");

  // A fila de envio aceita o tipo novo, e a mensagem sai com a data.
  const provedor = simularEnvioDeEmail();
  const correio = criarCorreio({
    conexoes: ambiente.banco.conexoes,
    segredo: `1:${"s".repeat(43)}`,
    provedor,
    remetente: "nao-responda@exemplo.invalid",
    agora: () => ambiente.relogio.agora(),
    registrar: () => {},
  });
  await correio.enfileirar(enviadas[0] as MensagemDeEmail);
  await correio.despachar();
  const [chegou] = provedor.retirar(email);
  expect(chegou?.texto).toContain(data);
});

it("dois pedidos juntos: um vale, o outro ouve que a conta já está suspensa", async () => {
  const { titular, email } = await comSenha("dois-pedidos");
  const cookie = await ambiente.identidade.entrar({ email, senha: SENHA });
  const respostas = await Promise.all([
    chamar(api(), "POST", titular, cookie),
    chamar(api(), "POST", titular, cookie),
  ]);
  expect(respostas.map(({ status }) => status).sort()).toEqual([200, 403]);
  expect(await marcas(titular)).toEqual([{ pedido: true }]);
});

it("conta suspensa no aceite é levada à tela da suspensão, e não a um erro", async () => {
  const pessoa = await ambiente.pessoa();
  await ambiente.comoAdmin(
    `UPDATE accounts SET deletion_requested_at = $2, deletion_due_at = $2::timestamptz + interval '7 days'
     WHERE owner_id = $1`,
    [pessoa.titular, ambiente.relogio.agora()],
  );
  const { POST: aceitar } = await import("../app/api/aceite/route.ts");
  const resposta = await aceitar(
    new Request(`${ORIGEM}/api/aceite`, {
      method: "POST",
      headers: {
        cookie: pessoa.cookie,
        origin: ORIGEM,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ conta: pessoa.titular, aceite: "on" }),
    }),
  );
  expect([resposta.status, resposta.headers.get("location")]).toEqual([303, "/conta-suspensa"]);
  cookieDaPagina = pessoa.cookie;
  const { default: Baixar } = await import("../app/aceite/baixar-dados/page.tsx");
  await expect(Baixar()).rejects.toMatchObject({
    digest: expect.stringContaining("/conta-suspensa"),
  });
});

it("quem esqueceu a senha recupera durante a espera, entra e só então desiste", async () => {
  const { titular, email } = await comSenha("esqueceu");
  const antes = await ambiente.identidade.entrar({ email, senha: SENHA });
  expect((await chamar(api(), "POST", titular, antes)).status).toBe(200);

  const agora = ambiente.relogio.agora();
  // Validade longa: o banco também confere o prazo do link pelo relógio dele.
  const token = await ambiente.identidade.senhas.emitirRecuperacao(email, agora, 300_000_000);
  expect(token).not.toBeNull();
  const trocada = await ambiente.identidade.senhas.redefinirSenha(
    { token: token as string, senha: NOVA, agora },
    () => null,
  );
  expect(trocada.situacao).toBe("trocada");
  // Recuperar não desiste sozinho.
  expect(await marcas(titular)).toEqual([{ pedido: true }]);

  const depois = await ambiente.identidade.entrar({ email, senha: NOVA });
  expect((await chamar(api(), "DELETE", titular, depois)).status).toBe(200);
  expect(await marcas(titular)).toEqual([{ pedido: false }]);
});

it("passado o prazo, a recuperação não sai mais", async () => {
  const { titular, email } = await comSenha("prazo-vencido");
  const cookie = await ambiente.identidade.entrar({ email, senha: SENHA });
  expect((await chamar(api(), "POST", titular, cookie)).status).toBe(200);
  // O prazo segue a hora do banco: para vê-lo passar, as datas voltam no tempo.
  await ambiente.comoAdmin(
    `UPDATE accounts SET deletion_requested_at = '2020-03-16T14:00:00Z',
       deletion_due_at = '2020-03-23T14:00:00Z' WHERE owner_id = $1`,
    [titular],
  );
  const agora = ambiente.relogio.agora();
  expect(await ambiente.identidade.senhas.emitirRecuperacao(email, agora, 3600)).toBeNull();
});

it("com a cópia atrasada a escrita pausa, e o pedido de exclusão continua", async () => {
  const { titular, email } = await comSenha("copia-atrasada");
  const cookie = await ambiente.identidade.entrar({ email, senha: SENHA });
  await ambiente.comoAdmin(`INSERT INTO recovery.changes (schema_name, table_name, key, recorded_at)
    VALUES ('sintetico', 'exclusao', NULL, clock_timestamp() - interval '2 hours')`);
  await ambiente.comoAdmin(
    "UPDATE recovery.copy_control SET configured = true, protection_enabled = true",
  );
  try {
    await expect(ambiente.banco.comoPessoa(titular, async () => {})).rejects.toThrow(/pausadas/);
    expect((await chamar(api(), "POST", titular, cookie)).status).toBe(200);
    expect(await marcas(titular)).toEqual([{ pedido: true }]);
    expect((await chamar(api(), "DELETE", titular, cookie)).status).toBe(200);
  } finally {
    await ambiente.comoAdmin(
      "DELETE FROM recovery.changes WHERE schema_name = 'sintetico' AND table_name = 'exclusao'",
    );
    await ambiente.comoAdmin("UPDATE recovery.copy_control SET configured = false");
  }
});

it("o papel da pessoa não grava as datas de exclusão, nem lê a fila delas", async () => {
  const { titular } = await ambiente.pessoa();
  for (const escrita of [
    sql`UPDATE accounts SET deletion_requested_at = now(), deletion_due_at = now() + interval '1 day'`,
    sql`UPDATE accounts SET deletion_requested_at = NULL, deletion_due_at = NULL`,
    sql`SELECT * FROM account_erasures`,
  ]) {
    await expect(
      ambiente.banco.comoPessoa(titular, (banco) => escrita.execute(banco)),
    ).rejects.toMatchObject({ code: "42501" });
  }
  // O executor toma a vez por função, sem ler a fila nem as datas.
  for (const leitura of [
    sql`SELECT * FROM account_erasures`,
    sql`SELECT deletion_requested_at FROM accounts`,
  ]) {
    await expect(
      ambiente.banco.comoExecutor((banco) => leitura.execute(banco)),
    ).rejects.toMatchObject({ code: "42501" });
  }
});

it("sem onde anotar, a seção de excluir não aparece em Ajustes", () => {
  const ids = (disponivel: boolean) => secoesDisponiveis(disponivel).map(({ id }) => id);
  expect(ids(true)).toContain("excluir-conta");
  expect(ids(false)).not.toContain("excluir-conta");
  expect(ids(false)).toHaveLength(ids(true).length - 1);
});

it("a tela da conta suspensa diz a data, e passado o prazo não oferece desistir", async () => {
  const { default: Pagina } = await import("../app/conta-suspensa/page.tsx");
  const pessoa = await ambiente.pessoa();
  cookieDaPagina = pessoa.cookie;
  const marcar = (ano: number) =>
    ambiente.comoAdmin(
      `UPDATE accounts SET deletion_requested_at = $2::timestamptz,
         deletion_due_at = $2::timestamptz + interval '7 days' WHERE owner_id = $1`,
      [pessoa.titular, `${ano}-03-16T14:00:00Z`],
    );

  await marcar(2099);
  const esperando = renderToStaticMarkup(await Pagina());
  expect(esperando).toContain("23 de março de 2099");
  expect(esperando).toContain("Desistir da exclusão");

  await marcar(2020);
  const vencida = renderToStaticMarkup(await Pagina());
  expect(vencida).toContain("23 de março de 2020");
  expect(vencida).not.toContain("Desistir da exclusão");
});
