/** A fila de envio (ADR 0063), pela porta, com o provedor sintético. */
import { instante } from "@app/base/tempo";
import { simularProvedorDeEmail } from "@app/conectores/simulador-email";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ambiente } from "../../testes/ambiente.ts";
import { criarCorreio, LIMITES_DE_EMAIL } from "../email.ts";
import { abrirAnotacoes } from "./apoio.ts";

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const SEGREDO = "s".repeat(64);
const REMETENTE = "nao-responda@exemplo.invalid";

let ambiente: Ambiente;
let adiantado = 0;
let provedor: ReturnType<typeof simularProvedorDeEmail>;
let registros: object[] = [];

const agora = () => instante(new Date(Date.now() + adiantado).toISOString());
const correio = (usado = provedor) =>
  criarCorreio({
    conexoes: ambiente.banco.conexoes,
    segredo: SEGREDO,
    provedor: usado,
    remetente: REMETENTE,
    agora,
    registrar: (registro) => registros.push(registro),
  });

beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
beforeEach(async () => {
  await ambiente.comoAdmin(
    "DELETE FROM identity.email_outbox; DELETE FROM identity.email_sent;" +
      " DELETE FROM identity.email_suppression; DELETE FROM identity.email_count",
  );
  adiantado = 0;
  registros = [];
  provedor = simularProvedorDeEmail();
});
afterAll(() => ambiente?.fechar());

/** Uma conta sintética com o e-mail confirmado. */
async function conta() {
  const { titular } = await ambiente.pessoa();
  const [linha] = await ambiente.comoAdmin<{ email: string }>(
    'UPDATE identity."user" SET "emailVerified" = true WHERE id = $1 RETURNING email',
    [titular],
  );
  return { titular, email: (linha as { email: string }).email };
}

async function recuperacao(email: string) {
  const token = await ambiente.identidade.senhas.emitirRecuperacao(email, agora(), 3600);
  const link = `https://exemplo.invalid/nova-senha#${token}`;
  return { tipo: "recuperacao" as const, para: email, assunto: "", texto: "", link };
}

async function pedir(email: string) {
  const mensagem = await recuperacao(email);
  await correio().enfileirar(mensagem);
  return mensagem;
}

const fila = () =>
  ambiente.comoAdmin<{ tudo: string }>(
    "SELECT row_to_json(f)::text || encode(sealed, 'escape') AS tudo FROM identity.email_outbox f",
  );
const links = () => provedor.entregues.map((e) => (e.mensagem as { link?: string }).link);

describe("a fila de envio", () => {
  it("o link só existe cifrado, sai uma vez, e a linha some", async () => {
    const a = await conta();
    const { link } = await pedir(a.email);

    const [guardada] = await fila();
    expect(guardada?.tudo).not.toContain(new URL(link).hash.slice(1));
    expect(guardada?.tudo).not.toContain(a.email);

    await correio().despachar();
    await correio().despachar();

    expect(links()).toEqual([link]);
    expect(provedor.entregues[0]?.envio.de.endereco).toBe(REMETENTE);
    expect(await fila()).toEqual([]);
    expect(JSON.stringify(registros)).not.toContain(a.email);
  });

  it("endereço sem conta não é guardado, e quebra de linha não vira cabeçalho", async () => {
    const mensagem = { tipo: "senha_trocada" as const, assunto: "", texto: "" };

    await correio().enfileirar({ ...mensagem, para: "ninguem@exemplo.invalid" });
    await correio().enfileirar({ ...mensagem, para: "a@exemplo.invalid\r\nBcc: b@x.invalid" });

    expect(await fila()).toEqual([]);
    expect(() =>
      criarCorreio({
        conexoes: ambiente.banco.conexoes,
        segredo: SEGREDO,
        provedor,
        remetente: "a@b\r\nBcc: c@d",
        agora,
        registrar: () => {},
      }),
    ).toThrow(/remetente/);
  });

  it("com o provedor fora do ar, fica na fila e sai quando ele volta, com a mesma chave", async () => {
    const a = await conta();
    await pedir(a.email);
    provedor.programar("fora_do_ar");

    await correio().despachar();
    await correio().despachar();
    expect(provedor.pedidos).toHaveLength(1);

    adiantado = MINUTO;
    await correio().despachar();

    expect(provedor.entregues).toHaveLength(1);
    expect(provedor.pedidos[1]?.envio.chave).toBe(provedor.pedidos[0]?.envio.chave);
  });

  it.each([
    [true, 1],
    [false, 2],
  ])("resposta perdida, com o provedor reconhecendo a chave: %s", async (reconhece, chegam) => {
    provedor = simularProvedorDeEmail({ reconheceRepeticao: reconhece });
    const a = await conta();
    await pedir(a.email);
    provedor.programar("resposta_perdida");

    await correio().despachar();
    adiantado = MINUTO;
    await correio().despachar();

    expect(provedor.entregues).toHaveLength(chegam);
    expect(await fila()).toEqual([]);
  });

  it("dois executores não enviam a mesma", async () => {
    const a = await conta();
    await pedir(a.email);
    const resposta = Promise.withResolvers<void>();
    provedor.programar({ esperar: resposta.promise });

    const primeiro = correio().despachar();
    // O segundo só entra com o primeiro já dentro do provedor.
    await vi.waitFor(() => expect(provedor.pedidos).toHaveLength(1));
    await correio().despachar();
    resposta.resolve();
    await primeiro;

    expect(provedor.pedidos).toHaveLength(1);
  });

  it("o que venceu na fila não sai", async () => {
    const a = await conta();
    await pedir(a.email);
    adiantado = HORA + MINUTO;

    await correio().despachar();

    expect(provedor.pedidos).toEqual([]);
    expect(await fila()).toEqual([]);
  });

  it("a troca de senha derruba o link que ainda estava na fila", async () => {
    const a = await conta();
    await pedir(a.email);
    await ambiente.comoAdmin("DELETE FROM identity.password_recovery WHERE owner_id = $1", [
      a.titular,
    ]);

    await correio().despachar();

    expect(provedor.pedidos).toEqual([]);
    expect(await fila()).toEqual([]);
  });

  it("o pedido novo tira o antigo que não saiu", async () => {
    const a = await conta();
    await pedir(a.email);
    const { link } = await pedir(a.email);

    await correio().despachar();

    expect(links()).toEqual([link]);
  });

  it.each([
    ["excluída", "DELETE FROM accounts WHERE owner_id = $1"],
    ["com o endereço trocado", `UPDATE identity."user" SET email = 'novo-' || email WHERE id = $1`],
  ])("conta %s não recebe", async (_caso, mudanca) => {
    const a = await conta();
    await pedir(a.email);
    await ambiente.comoAdmin(mudanca, [a.titular]);

    await correio().despachar();

    expect(provedor.pedidos).toEqual([]);
    expect(await fila()).toEqual([]);
  });

  it("o que é de uma conta não abre na linha de outra", async () => {
    const [a, b] = [await conta(), await conta()];
    await pedir(a.email);
    await pedir(b.email);
    await ambiente.comoAdmin(
      "UPDATE identity.email_outbox SET sealed = (SELECT sealed FROM identity.email_outbox" +
        " WHERE owner_id = $2) WHERE owner_id = $1",
      [a.titular, b.titular],
    );

    await correio().despachar();

    expect(provedor.entregues.map((e) => e.mensagem.para)).toEqual([b.email]);
  });

  it("passado o limite da hora, espera a vaga, e o dono ainda recebe o último pedido", async () => {
    const a = await conta();
    for (let n = 0; n < LIMITES_DE_EMAIL.porHoraEEndereco; n++) {
      await pedir(a.email);
      await correio().despachar();
    }
    adiantado = MINUTO;
    const { link } = await pedir(a.email);
    await correio().despachar();
    expect(provedor.entregues).toHaveLength(LIMITES_DE_EMAIL.porHoraEEndereco);

    adiantado = HORA + 1_000;
    await correio().despachar();

    expect(links().at(-1)).toBe(link);
  });

  it("o limite do provedor adia sem gastar tentativa", async () => {
    const a = await conta();
    await pedir(a.email);
    provedor.programar({ limite: 600 });

    await correio().despachar();
    adiantado = 5 * MINUTO;
    await correio().despachar();
    expect(provedor.pedidos).toHaveLength(1);

    adiantado = 11 * MINUTO;
    await correio().despachar();
    expect(provedor.entregues).toHaveLength(1);
  });

  it.each(["devolvido", "reclamacao", "recusado no envio"] as const)(
    "endereço %s deixa de receber",
    async (motivo) => {
      const a = await conta();
      if (motivo === "recusado no envio") {
        provedor.programar("endereco_inexistente");
        await pedir(a.email);
        await correio().despachar();
      } else {
        await correio().registrarRetorno(a.email.toUpperCase(), motivo);
      }
      const antes = provedor.pedidos.length;

      await pedir(a.email);
      adiantado = 10 * MINUTO;
      await correio().despachar();

      expect(provedor.pedidos).toHaveLength(antes);
      expect(provedor.entregues).toEqual([]);
      expect(await fila()).toEqual([]);
    },
  );

  it("conta o que saiu e o que voltou no dia, sem endereço", async () => {
    const [a, b] = [await conta(), await conta()];
    await pedir(a.email);
    await correio().despachar();
    await correio().registrarRetorno(b.email, "reclamacao");

    expect(await correio().contagemDoDia(agora().slice(0, 10))).toEqual({
      enviado: 1,
      reclamacao: 1,
    });
    const linhas = await ambiente.comoAdmin("SELECT * FROM identity.email_count");
    expect(JSON.stringify(linhas)).not.toContain("@");
  });
});
