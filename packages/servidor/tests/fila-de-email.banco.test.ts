/** A fila de envio (ADR 0063), pela porta, com o provedor sintético. */
import { instante } from "@app/base/tempo";
import { simularProvedorDeEmail } from "@app/conectores/simulador-email";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ambiente } from "../../testes/ambiente.ts";
import { type Correio, criarCorreio, LIMITES_DE_EMAIL } from "../email.ts";
import { abrirAnotacoes } from "./apoio.ts";

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;
const SEGREDO = `1:${"s".repeat(43)}`;
const NOVO = `2:${"n".repeat(43)}`;
const REMETENTE = "nao-responda@exemplo.invalid";

let ambiente: Ambiente;
let adiantado = 0;
let provedor: ReturnType<typeof simularProvedorDeEmail>;
let registros: object[] = [];

const agora = () => instante(new Date(Date.now() + adiantado).toISOString());
const correio = (segredo = SEGREDO, prazoDoEnvioMs?: number) =>
  criarCorreio({
    ...(prazoDoEnvioMs && { prazoDoEnvioMs }),
    conexoes: ambiente.banco.conexoes,
    segredo,
    provedor,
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

const avisar = ({ email, titular }: { email: string; titular: string }) =>
  correio().enfileirar({
    tipo: "senha_trocada",
    para: email,
    conta: titular,
    assunto: "",
    texto: "",
  });
const confirmacao = ({ email }: { email: string }) => ({
  tipo: "confirmacao" as const,
  para: email,
  assunto: "",
  texto: "",
  link: "https://exemplo.invalid/confirmar#sintetico",
  codigo: "000000",
});
/** Manda confirmações que enchem a hora do endereço. */
async function encherDeConfirmacoes(email: string) {
  for (let n = 0; n < LIMITES_DE_EMAIL.porHoraEEndereco; n++) {
    await correio().enfileirar(confirmacao({ email }));
    await correio().despachar();
  }
}
const trocarSenha = (titular: string) =>
  ambiente.comoAdmin("DELETE FROM identity.password_recovery WHERE owner_id = $1", [titular]);
const chegaram = () => provedor.entregues.map((e) => e.mensagem.tipo);

/** Enche a hora do endereço com links que ainda valem. */
async function encher(email: string) {
  for (let n = 0; n < LIMITES_DE_EMAIL.porHoraEEndereco; n++) {
    await pedir(email);
    await correio().despachar();
  }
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
    const mensagem = {
      tipo: "recuperacao" as const,
      assunto: "",
      texto: "",
      link: "https://exemplo.invalid/nova-senha#sintetico",
    };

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

  it("após resposta perdida e espera longa, envia outro link ainda válido", async () => {
    const a = await conta();
    await pedir(a.email);
    provedor.programar("resposta_perdida");
    await correio().despachar();
    expect(provedor.entregues).toHaveLength(1);
    adiantado = 2 * HORA;
    await correio().despachar();
    expect(provedor.entregues).toHaveLength(2);
    expect(provedor.pedidos[0]?.envio.chave).not.toBe(provedor.pedidos[1]?.envio.chave);
    const link = links().at(-1);
    expect(link).toBeDefined();
    expect(
      await ambiente.identidade.senhas.conferirRecuperacao(
        new URL(link as string).hash.slice(1),
        agora(),
      ),
    ).toBe(true);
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

  it("a confirmação que venceu na fila não sai", async () => {
    const a = await conta();
    await correio().enfileirar(confirmacao(a));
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

  it("a recuperação adiada sai com link válido mesmo após o prazo do pedido", async () => {
    const a = await conta();
    await encher(a.email);
    const anterior = await pedir(a.email);
    await correio().despachar();
    expect(provedor.entregues).toHaveLength(LIMITES_DE_EMAIL.porHoraEEndereco);

    adiantado = 2 * HORA;
    expect(
      await ambiente.identidade.senhas.conferirRecuperacao(
        new URL(anterior.link).hash.slice(1),
        agora(),
      ),
    ).toBe(false);
    await correio().despachar();

    expect(provedor.entregues).toHaveLength(LIMITES_DE_EMAIL.porHoraEEndereco + 1);
    const link = links().at(-1);
    expect(link).toBeDefined();
    const token = new URL(link as string).hash.slice(1);
    expect(await ambiente.identidade.senhas.conferirRecuperacao(token, agora())).toBe(true);
  });

  it("a recuperação ainda aguardando mais de um dia nasce válida no envio", async () => {
    const a = await conta();
    const { link } = await pedir(a.email);
    adiantado = 26 * HORA;
    expect(
      await ambiente.identidade.senhas.conferirRecuperacao(new URL(link).hash.slice(1), agora()),
    ).toBe(false);
    await correio().despachar();
    expect(provedor.entregues).toHaveLength(1);
    const recebido = links().at(-1);
    expect(recebido).toBeDefined();
    expect(
      await ambiente.identidade.senhas.conferirRecuperacao(
        new URL(recebido as string).hash.slice(1),
        agora(),
      ),
    ).toBe(true);
  });

  it("um pedido com token inválido não retira recuperação válida da fila", async () => {
    const a = await conta();
    const anterior = await pedir(a.email);
    await correio().enfileirar({
      tipo: "recuperacao",
      para: a.email,
      assunto: "",
      texto: "",
      link: "https://exemplo.invalid/nova-senha#token-sintetico-invalido",
    });
    await correio().despachar();
    expect(links()).toEqual([anterior.link]);
  });

  it("não renova recuperação revogada pela troca de senha enquanto aguardava", async () => {
    const a = await conta();
    await encher(a.email);
    await pedir(a.email);
    await correio().despachar();
    await trocarSenha(a.titular);
    adiantado = 2 * HORA;
    await correio().despachar();
    expect(provedor.entregues).toHaveLength(LIMITES_DE_EMAIL.porHoraEEndereco);
    expect(await fila()).toEqual([]);
  });

  it("o aviso genérico de segurança usa a mesma fila e não leva conteúdo privado", async () => {
    const a = await conta();
    await encher(a.email);
    await correio().enfileirar({
      tipo: "seguranca",
      para: a.email,
      conta: a.titular,
      assunto: "",
      texto: "",
    });
    await correio().despachar();
    const mensagem = provedor.entregues.at(-1)?.mensagem;
    expect(mensagem?.tipo).toBe("seguranca");
    expect(JSON.stringify(mensagem)).not.toMatch(/senha sintética|envelope|chave de recuperação/);
  });

  it("o aviso de senha trocada sai na hora, mesmo com o limite cheio", async () => {
    const a = await conta();
    await encher(a.email);

    await avisar(a);
    await correio().despachar();

    expect(chegaram().at(-1)).toBe("senha_trocada");
  });

  it("a troca de senha mata os links e libera a recuperação", async () => {
    const a = await conta();
    await encher(a.email);
    await trocarSenha(a.titular);

    const { link } = await pedir(a.email);
    await correio().despachar();

    expect(links().at(-1)).toBe(link);
  });

  it("o aviso vai ao endereço que era da conta, e o seguinte não o tira da fila", async () => {
    const a = await conta();
    await avisar(a);
    await ambiente.comoAdmin(`UPDATE identity."user" SET email = 'novo-' || email WHERE id = $1`, [
      a.titular,
    ]);
    await avisar({ ...a, email: `novo-${a.email}` });

    await correio().despachar();

    expect(provedor.entregues.map((e) => e.mensagem.para).sort()).toEqual(
      [a.email, `novo-${a.email}`].sort(),
    );
  });

  it("a conta excluída leva o aviso junto", async () => {
    const a = await conta();
    await avisar(a);
    await ambiente.comoAdmin("DELETE FROM accounts WHERE owner_id = $1", [a.titular]);

    await correio().despachar();

    expect(provedor.pedidos).toEqual([]);
  });

  it("numa rajada ninguém espera a trava, e sai uma mensagem só", async () => {
    const a = await conta();
    const ocupante = await ambiente.banco.conexoes.connect();
    try {
      await ocupante.query("BEGIN");
      await ocupante.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        `email|${a.titular}|recuperacao`,
      ]);
      // Com a trava ocupada, os pedidos terminam do mesmo jeito.
      for (let n = 0; n < 3; n++) await pedir(a.email);
    } finally {
      await ocupante.query("COMMIT");
      ocupante.release();
    }
    const { link } = await pedir(a.email);

    await correio().despachar();

    expect(links()).toEqual([link]);
    expect(await fila()).toEqual([]);
  });

  it("o aviso de segurança só é desistido pelo prazo de um dia", async () => {
    const a = await conta();
    await avisar(a);
    provedor.programar(...Array.from({ length: 60 }, () => "fora_do_ar" as const));

    for (let meiaHora = 0; meiaHora <= 46; meiaHora++) {
      adiantado = meiaHora * 30 * MINUTO;
      await correio().despachar();
    }

    expect(provedor.pedidos.length).toBeGreaterThan(LIMITES_DE_EMAIL.tentativas);
    expect(await fila()).toHaveLength(1);

    adiantado = 24 * HORA + MINUTO;
    await correio().despachar();

    expect(await fila()).toEqual([]);
    expect(await correio().contagemDoDia(agora().slice(0, 10))).toEqual({ desistencia: 1 });
  });

  it("passado o teto do dia, a recuperação sai uma por hora, e o aviso passa assim mesmo", async () => {
    const a = await conta();
    await encher(a.email);
    adiantado = HORA + MINUTO;
    await encher(a.email);

    adiantado = HORA + 10 * MINUTO;
    const { link } = await pedir(a.email);
    await correio().despachar();
    expect(provedor.entregues).toHaveLength(LIMITES_DE_EMAIL.porDiaEEndereco);
    await avisar(a);
    await correio().despachar();
    expect(chegaram().at(-1)).toBe("senha_trocada");

    // Uma hora depois do último envio de recuperação, e não um dia depois do primeiro.
    adiantado = 2 * HORA + 2 * MINUTO;
    await correio().despachar();
    expect(links().at(-1)).toBe(link);
  });

  it("a confirmação tem a sua conta, e o descarte pelo teto diz o motivo", async () => {
    const a = await conta();
    await encherDeConfirmacoes(a.email);
    adiantado = HORA + MINUTO;
    await encherDeConfirmacoes(a.email);
    adiantado = 2 * HORA + 2 * MINUTO;

    await correio().enfileirar(confirmacao(a));
    await correio().despachar();
    const { link } = await pedir(a.email);
    await correio().despachar();

    expect(chegaram().filter((tipo) => tipo === "confirmacao")).toHaveLength(
      LIMITES_DE_EMAIL.porDiaEEndereco,
    );
    expect(links().at(-1)).toBe(link);
    expect(registros).toContainEqual(expect.objectContaining({ codigo: "limite_do_dia" }));
    expect((await correio().contagemDoDia(agora().slice(0, 10))).limite_do_dia).toBe(1);
  });

  it("o aviso guarda a conta declarada, mesmo que o endereço mude antes", async () => {
    const a = await conta();
    await ambiente.comoAdmin(`UPDATE identity."user" SET email = 'novo-' || email WHERE id = $1`, [
      a.titular,
    ]);

    await avisar(a);
    await correio().despachar();

    expect(provedor.entregues.map((e) => e.mensagem.para)).toEqual([a.email]);
  });

  it("na troca do segredo, a versão anterior ainda lê a fila e a supressão", async () => {
    const [a, b] = [await conta(), await conta()];
    await correio().registrarRetorno(a.email, "reclamacao", "recuperacao");
    await pedir(b.email);

    const emTroca = correio(`${NOVO},${SEGREDO}`);
    await emTroca.enfileirar(await recuperacao(a.email));
    await emTroca.despachar();

    expect(provedor.entregues.map((e) => e.mensagem.para)).toEqual([b.email]);
  });

  it("o que não abre é desistido, e aparece no registro e na contagem", async () => {
    const a = await conta();
    await pedir(a.email);

    await correio(NOVO).despachar();

    expect(provedor.pedidos).toEqual([]);
    expect(await fila()).toEqual([]);
    expect(registros).toContainEqual(expect.objectContaining({ codigo: "ilegivel" }));
    expect(await correio().contagemDoDia(agora().slice(0, 10))).toEqual({ desistencia: 1 });
  });

  it("o envio que passa do prazo é largado, e o prazo cabe dentro da posse", async () => {
    const a = await conta();
    await pedir(a.email);
    provedor.programar({ esperar: Promise.withResolvers<void>().promise });

    await correio(SEGREDO, 50).despachar();

    expect(registros).toContainEqual(expect.objectContaining({ codigo: "envio_indisponivel" }));
    expect(provedor.pedidos[0]?.envio.sinal?.aborted).toBe(true);
    expect(LIMITES_DE_EMAIL.prazoDoEnvioMs).toBeLessThan(LIMITES_DE_EMAIL.posseMs);
  });

  it("quem perdeu a posse não encurta a espera nem faz a tentativa voltar", async () => {
    const a = await conta();
    await pedir(a.email);
    const lento = Promise.withResolvers<void>();
    provedor.programar({ esperar: lento.promise }, { limite: 1800 });
    const atrasado = correio().despachar();
    await vi.waitFor(() => expect(provedor.pedidos).toHaveLength(1));
    adiantado = 2 * MINUTO;
    await correio().despachar();
    const estado = () =>
      ambiente.comoAdmin(
        "SELECT next_attempt_at, attempts, lease_number FROM identity.email_outbox",
      );
    const antes = await estado();

    lento.reject(new Error("sem resposta"));
    await atrasado;

    expect(await estado()).toEqual(antes);
    expect(antes).toEqual([expect.objectContaining({ attempts: 0, lease_number: 2 })]);
  });

  it("dois envios da mesma mensagem contam uma vez", async () => {
    provedor = simularProvedorDeEmail({ reconheceRepeticao: false });
    const a = await conta();
    await pedir(a.email);
    const lento = Promise.withResolvers<void>();
    provedor.programar({ esperar: lento.promise });
    const atrasado = correio().despachar();
    await vi.waitFor(() => expect(provedor.pedidos).toHaveLength(1));
    adiantado = 2 * MINUTO;
    await correio().despachar();
    lento.resolve();
    await atrasado;

    expect(provedor.entregues).toHaveLength(2);
    expect(await correio().contagemDoDia(agora().slice(0, 10))).toEqual({ enviado: 1 });
    expect(await fila()).toEqual([]);
  });

  it("a conta declarada leva a confirmação ao endereço novo e o aviso ao anterior", async () => {
    const a = await conta();
    const vazio = { assunto: "", texto: "" };

    await correio().enfileirar({
      ...vazio,
      tipo: "confirmacao",
      para: `novo-${a.email}`,
      link: "https://exemplo.invalid/confirmar#sintetico",
      codigo: "000000",
      conta: a.titular,
    });
    await correio().enfileirar({
      ...vazio,
      tipo: "email_trocado",
      para: `anterior-${a.email}`,
      conta: a.titular,
    });
    await correio().despachar();

    expect(provedor.entregues.map((e) => [e.mensagem.tipo, e.mensagem.para]).sort()).toEqual([
      ["confirmacao", `novo-${a.email}`],
      ["email_trocado", `anterior-${a.email}`],
    ]);
  });

  it("nada é descartado sem registro", async () => {
    const a = await conta();
    await correio().enfileirar({
      tipo: "email_trocado",
      para: a.email,
      assunto: "",
      texto: "",
      conta: crypto.randomUUID(),
    });
    await correio().enfileirar({
      tipo: "recuperacao",
      para: "ninguem@exemplo.invalid",
      assunto: "",
      texto: "",
      link: "https://exemplo.invalid/nova-senha#sintetico",
    });
    await pedir(a.email);
    await pedir(a.email);

    const codigos = registros.map((r) => (r as { codigo: string }).codigo);
    expect(codigos).toEqual(["sem_conta", "sem_conta", "substituido"]);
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
        await correio().registrarRetorno(a.email.toUpperCase(), motivo, "recuperacao");
      }
      const antes = provedor.pedidos.length;

      await pedir(a.email);
      adiantado = 10 * MINUTO;
      await correio().despachar();

      expect(provedor.pedidos).toHaveLength(antes);
      expect(provedor.entregues).toEqual([]);
      expect(await fila()).toEqual([]);
      expect(registros).toContainEqual(
        expect.objectContaining({ tipo: "recuperacao", codigo: "suprimido", contagem: 1 }),
      );
      expect((await correio().contagemDoDia(agora().slice(0, 10))).suprimido).toBe(1);
    },
  );

  it("conta o que saiu e o que voltou no dia, sem endereço", async () => {
    const [a, b] = [await conta(), await conta()];
    await pedir(a.email);
    await correio().despachar();
    await correio().registrarRetorno(b.email, "reclamacao", "recuperacao");

    expect(await correio().contagemDoDia(agora().slice(0, 10))).toEqual({
      enviado: 1,
      reclamacao: 1,
    });
    const linhas = await ambiente.comoAdmin("SELECT * FROM identity.email_count");
    expect(JSON.stringify(linhas)).not.toContain("@");
  });
});

it("a fila entrega disputa válida e cancela a que já não vale", async () => {
  const pessoa = await ambiente.pessoa();
  const [perfil] = await ambiente.comoAdmin<{ email: string }>(
    'SELECT email FROM identity."user" WHERE id = $1',
    [pessoa.titular],
  );
  if (!perfil) throw new Error("Falta endereço sintético.");
  const token = await ambiente.identidade.disputa.emitir(perfil.email, agora());
  if (!token) throw new Error("Falta link sintético.");
  const mensagem = {
    tipo: "disputa" as const,
    para: perfil.email,
    assunto: "",
    texto: "",
    link: `https://exemplo.invalid/recuperar-conta#${token}`,
  };
  await correio().enfileirar(mensagem);
  await correio().despachar();
  expect(chegaram()).toEqual(["disputa"]);
  const outro = await ambiente.identidade.disputa.emitir(perfil.email, agora());
  if (!outro) throw new Error("Falta segundo link sintético.");
  await correio().enfileirar({
    ...mensagem,
    link: `https://exemplo.invalid/recuperar-conta#${outro}`,
  });
  await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = true WHERE id = $1', [
    pessoa.titular,
  ]);
  await correio().despachar();
  expect(chegaram()).toEqual(["disputa"]);
});

it("confirmações não consomem a cota da disputa na fila", async () => {
  const pessoa = await ambiente.pessoa();
  const [perfil] = await ambiente.comoAdmin<{ email: string }>(
    'SELECT email FROM identity."user" WHERE id = $1',
    [pessoa.titular],
  );
  if (!perfil) throw new Error("Falta endereço sintético.");
  await encherDeConfirmacoes(perfil.email);
  const token = await ambiente.identidade.disputa.emitir(perfil.email, agora());
  if (!token) throw new Error("Falta link sintético de disputa.");
  await correio().enfileirar({
    tipo: "disputa",
    para: perfil.email,
    assunto: "",
    texto: "",
    link: `https://exemplo.invalid/recuperar-conta#${token}`,
  });
  await correio().despachar();
  expect(chegaram().filter((tipo) => tipo === "disputa")).toHaveLength(1);
});

it("aviso usa a mesma chave nas tentativas e confere a reserva", async () => {
  const { titular, email } = await conta();
  const conferir = vi.fn(async () => true);
  const filaDeAvisos = criarCorreio({
    conexoes: ambiente.banco.conexoes,
    segredo: SEGREDO,
    provedor,
    remetente: REMETENTE,
    agora,
    registrar: (registro) => registros.push(registro),
    conferirAviso: conferir,
  });
  const mensagem = {
    tipo: "aviso" as const,
    para: email,
    conta: titular,
    ocorrencia: crypto.randomUUID(),
    link: "https://exemplo.invalid/financas",
    cancelamento: "https://exemplo.invalid/cancelar-avisos?codigo=sintetico",
    assunto: "",
    texto: "",
  };
  await filaDeAvisos.enfileirar(mensagem);
  provedor.programar("resposta_perdida");
  await filaDeAvisos.despachar();
  adiantado = MINUTO;
  await filaDeAvisos.despachar();
  expect(conferir).toHaveBeenCalledTimes(2);
  expect(provedor.entregues).toHaveLength(1);
  expect(provedor.pedidos[0]?.envio.chave).toBe(provedor.pedidos[1]?.envio.chave);
  expect(provedor.entregues[0]?.mensagem.assunto).toBe("Você tem um aviso no aplicativo");
  expect(provedor.entregues[0]?.envio.cabecalhos).toEqual({
    "List-Unsubscribe": `<${mensagem.cancelamento}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  });
  expect(provedor.entregues[0]?.mensagem).not.toHaveProperty("conta");
  expect(provedor.entregues[0]?.mensagem).not.toHaveProperty("ocorrencia");
});

it("uma reserva recusada não envia e não interfere em outro tipo", async () => {
  const { titular, email } = await conta();
  const filaDeAvisos = criarCorreio({
    conexoes: ambiente.banco.conexoes,
    segredo: SEGREDO,
    provedor,
    remetente: REMETENTE,
    agora,
    registrar: (registro) => registros.push(registro),
    conferirAviso: async () => false,
  });
  await filaDeAvisos.enfileirar({
    tipo: "aviso",
    para: email,
    conta: titular,
    ocorrencia: crypto.randomUUID(),
    link: "https://exemplo.invalid/financas",
    cancelamento: "https://exemplo.invalid/cancelar-avisos?codigo=sintetico",
    assunto: "",
    texto: "",
  });
  await filaDeAvisos.enfileirar(confirmacao({ email }));
  await filaDeAvisos.despachar();
  expect(chegaram()).toEqual(["confirmacao"]);
});

it("reclamação de aviso suprime só avisos e preserva a recuperação", async () => {
  const a = await conta();
  const filaDeAvisos = criarCorreio({
    conexoes: ambiente.banco.conexoes,
    segredo: SEGREDO,
    provedor,
    remetente: REMETENTE,
    agora,
    registrar: (registro) => registros.push(registro),
    conferirAviso: async () => true,
  });
  await filaDeAvisos.enfileirar({
    tipo: "aviso",
    para: a.email,
    conta: a.titular,
    ocorrencia: crypto.randomUUID(),
    link: "https://exemplo.invalid/financas",
    cancelamento: "https://exemplo.invalid/cancelar-avisos?codigo=sintetico",
    assunto: "",
    texto: "",
  });
  await filaDeAvisos.registrarRetorno(a.email, "reclamacao", "aviso");
  await filaDeAvisos.enfileirar(await recuperacao(a.email));
  await filaDeAvisos.despachar();
  expect(chegaram()).toEqual(["recuperacao"]);
});

it("a reclamação de um aviso tem prazo próprio e não renova a supressão geral", async () => {
  const a = await conta();
  const filaDeAvisos = criarCorreio({
    conexoes: ambiente.banco.conexoes,
    segredo: SEGREDO,
    provedor,
    remetente: REMETENTE,
    agora,
    registrar: (registro) => registros.push(registro),
    conferirAviso: async () => true,
  });
  adiantado = -181 * DIA;
  await filaDeAvisos.registrarRetorno(a.email, "devolvido", "recuperacao");
  adiantado = -81 * DIA;
  await filaDeAvisos.registrarRetorno(a.email, "reclamacao", "aviso");

  // Vencida a supressão geral, a recuperação sai; a dos avisos ainda vale.
  adiantado = 0;
  await filaDeAvisos.enfileirar(await recuperacao(a.email));
  await filaDeAvisos.enfileirar({
    tipo: "aviso",
    para: a.email,
    conta: a.titular,
    ocorrencia: crypto.randomUUID(),
    link: "https://exemplo.invalid/financas",
    cancelamento: "https://exemplo.invalid/cancelar-avisos?codigo=sintetico",
    assunto: "",
    texto: "",
  });
  await filaDeAvisos.despachar();

  expect(chegaram()).toEqual(["recuperacao"]);
});

// O tipo é obrigatório: sem ele, a reclamação de um aviso valeria para todo e-mail.
const _semTipo = (correioSintetico: Correio) =>
  // @ts-expect-error
  correioSintetico.registrarRetorno("pessoa@exemplo.invalid", "reclamacao");

it("falha na conferência de um aviso não segura outro aviso", async () => {
  const a = await conta();
  const b = await conta();
  const filaDeAvisos = criarCorreio({
    conexoes: ambiente.banco.conexoes,
    segredo: SEGREDO,
    provedor,
    remetente: REMETENTE,
    agora,
    registrar: (registro) => registros.push(registro),
    conferirAviso: async (conexao, titular) => {
      if (titular === a.titular) await conexao.query("SELECT 1 / 0");
      return true;
    },
  });
  for (const pessoa of [a, b])
    await filaDeAvisos.enfileirar({
      tipo: "aviso",
      para: pessoa.email,
      conta: pessoa.titular,
      ocorrencia: crypto.randomUUID(),
      link: "https://exemplo.invalid/financas",
      cancelamento: "https://exemplo.invalid/cancelar-avisos?codigo=sintetico",
      assunto: "",
      texto: "",
    });
  await filaDeAvisos.despachar();
  expect(provedor.entregues.map(({ mensagem }) => mensagem.para)).toEqual([b.email]);
});

it("a disputa vencida na fila não é enviada", async () => {
  const pessoa = await ambiente.pessoa();
  const [perfil] = await ambiente.comoAdmin<{ email: string }>(
    'SELECT email FROM identity."user" WHERE id = $1',
    [pessoa.titular],
  );
  if (!perfil) throw new Error("Falta endereço sintético.");
  const token = await ambiente.identidade.disputa.emitir(perfil.email, agora());
  if (!token) throw new Error("Falta link sintético.");
  await correio().enfileirar({
    tipo: "disputa",
    para: perfil.email,
    assunto: "",
    texto: "",
    link: `https://exemplo.invalid/recuperar-conta#${token}`,
  });
  adiantado = 26 * HORA;
  await correio().despachar();
  expect(chegaram()).toEqual([]);
  expect(await fila()).toEqual([]);
});

it("a exclusão pode tomar a fila enquanto a entrega espera a trava da conta", {
  timeout: 10_000,
}, async () => {
  const pessoa = await conta();
  const fila = criarCorreio({
    conexoes: ambiente.banco.conexoes,
    segredo: SEGREDO,
    provedor,
    remetente: REMETENTE,
    agora,
    registrar: () => {},
    conferirAviso: async (conexao, titular) => {
      const { rows } = await conexao.query<{ ativa: boolean }>(
        "SELECT public.conta_ativa_para_limpeza($1::uuid) AS ativa",
        [titular],
      );
      return rows[0]?.ativa === true;
    },
  });
  await fila.enfileirar({
    tipo: "aviso",
    para: pessoa.email,
    conta: pessoa.titular,
    ocorrencia: crypto.randomUUID(),
    link: "https://exemplo.invalid/financas",
    cancelamento: "https://exemplo.invalid/cancelar-avisos?codigo=sintetico",
    assunto: "",
    texto: "",
  });
  const exclusao = new pg.Client(ambiente.configuracao("app_migrator"));
  await exclusao.connect();
  let entrega: Promise<unknown> | undefined;
  try {
    await exclusao.query("BEGIN");
    await exclusao.query("SELECT 1 FROM accounts WHERE owner_id = $1 FOR UPDATE", [pessoa.titular]);
    const {
      rows: [processo],
    } = await exclusao.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    if (!processo) throw new Error("Processo sintético ausente.");
    entrega = fila.despachar().then(
      () => null,
      (erro: unknown) => erro,
    );
    await vi.waitFor(
      async () => {
        const [linha] = await ambiente.comoAdmin<{ esperando: boolean }>(
          "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)) AND query LIKE 'SELECT public.conta_ativa_para_limpeza%') AS esperando",
          [processo.pid],
        );
        expect(linha?.esperando).toBe(true);
      },
      { timeout: 5_000 },
    );
    // NOWAIT demonstra a ordem sem aguardar o detector de impasses do Postgres.
    await exclusao.query(
      "SELECT id FROM identity.email_outbox WHERE owner_id = $1 FOR UPDATE NOWAIT",
      [pessoa.titular],
    );
    await exclusao.query("DELETE FROM identity.email_outbox WHERE owner_id = $1", [pessoa.titular]);
    await exclusao.query("COMMIT");
    expect(await entrega).toBeNull();
    expect(provedor.entregues).toHaveLength(0);
  } finally {
    await exclusao.query("ROLLBACK").catch(() => {});
    await exclusao.end();
    await entrega;
  }
});

/** A outra conexão fica parada na conta até o teste decidir liberá-la. */
async function contaTravada(titular: string) {
  const conexao = new pg.Client(ambiente.configuracao("app_migrator"));
  await conexao.connect();
  await conexao.query("BEGIN");
  await conexao.query("SELECT 1 FROM accounts WHERE owner_id = $1 FOR UPDATE", [titular]);
  const { rows } = await conexao.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
  if (!rows[0]) throw new Error("Processo sintético ausente.");
  return { conexao, pid: rows[0].pid };
}

async function aguardarDependente(pid: number) {
  await vi.waitFor(
    async () => {
      const [linha] = await ambiente.comoAdmin<{ esperando: boolean }>(
        "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))) AS esperando",
        [pid],
      );
      expect(linha?.esperando).toBe(true);
    },
    { timeout: 5_000 },
  );
}

it("ao gravar, a conta é travada antes do callback e da fila", { timeout: 10_000 }, async () => {
  const pessoa = await conta();
  const parada = await contaTravada(pessoa.titular);
  const aoGravar = vi.fn(async () => true);
  let gravacao: Promise<unknown> | undefined;
  try {
    gravacao = correio()
      .enfileirar(
        {
          tipo: "senha_trocada",
          para: pessoa.email,
          conta: pessoa.titular,
          assunto: "",
          texto: "",
        },
        aoGravar,
      )
      .then(
        () => null,
        (erro: unknown) => erro,
      );
    await aguardarDependente(parada.pid);
    expect(aoGravar).not.toHaveBeenCalled();
    await parada.conexao.query("COMMIT");
    expect(await gravacao).toBeNull();
    expect(aoGravar).toHaveBeenCalledOnce();
    expect(await fila()).toHaveLength(1);
  } finally {
    await parada.conexao.query("ROLLBACK").catch(() => {});
    await parada.conexao.end();
    await gravacao;
  }
});

it("renovar o link espera a conta antes de travar a fila da exclusão", {
  timeout: 10_000,
}, async () => {
  const pessoa = await conta();
  await pedir(pessoa.email);
  await ambiente.comoAdmin(
    "UPDATE identity.password_recovery SET queued = false, expires_at = clock_timestamp() - interval '1 minute' WHERE owner_id = $1",
    [pessoa.titular],
  );
  const parada = await contaTravada(pessoa.titular);
  let entrega: Promise<unknown> | undefined;
  try {
    entrega = correio()
      .despachar()
      .then(
        () => null,
        (erro: unknown) => erro,
      );
    await aguardarDependente(parada.pid);
    await parada.conexao.query(
      "SELECT id FROM identity.email_outbox WHERE owner_id = $1 FOR UPDATE NOWAIT",
      [pessoa.titular],
    );
    await parada.conexao.query("DELETE FROM identity.email_outbox WHERE owner_id = $1", [
      pessoa.titular,
    ]);
    await parada.conexao.query("COMMIT");
    expect(await entrega).toBeNull();
    expect(provedor.entregues).toHaveLength(0);
  } finally {
    await parada.conexao.query("ROLLBACK").catch(() => {});
    await parada.conexao.end();
    await entrega;
  }
});

it("uma conta presa não impede enviar o aviso de outra no mesmo passe", {
  timeout: 15_000,
}, async () => {
  const primeira = await conta();
  const segunda = await conta();
  const correioAvisos = criarCorreio({
    conexoes: ambiente.banco.conexoes,
    segredo: SEGREDO,
    provedor,
    remetente: REMETENTE,
    agora,
    registrar: () => {},
    conferirAviso: async () => true,
  });
  for (const pessoa of [primeira, primeira, primeira, primeira, primeira, segunda])
    await correioAvisos.enfileirar({
      tipo: "aviso",
      para: pessoa.email,
      conta: pessoa.titular,
      ocorrencia: crypto.randomUUID(),
      link: "https://exemplo.invalid/financas",
      cancelamento: "https://exemplo.invalid/cancelar-avisos?codigo=sintetico",
      assunto: "",
      texto: "",
    });
  await ambiente.comoAdmin(
    "UPDATE identity.email_outbox SET next_attempt_at = $2::timestamptz - interval '2 seconds' WHERE owner_id = $1",
    [primeira.titular, agora()],
  );
  const parada = await contaTravada(primeira.titular);
  let entrega: Promise<unknown> | undefined;
  try {
    entrega = correioAvisos.despachar().then(
      () => null,
      (erro: unknown) => erro,
    );
    await vi.waitFor(
      () =>
        expect(provedor.entregues.map(({ mensagem }) => mensagem.para)).toEqual([segunda.email]),
      { timeout: 5_000 },
    );
    expect(await entrega).toBeNull();
    await parada.conexao.query("COMMIT");
    await correioAvisos.despachar();
    expect(provedor.entregues.map(({ mensagem }) => mensagem.para)).toEqual([
      segunda.email,
      ...Array(5).fill(primeira.email),
    ]);
  } finally {
    await parada.conexao.query("ROLLBACK").catch(() => {});
    await parada.conexao.end();
    await entrega;
  }
});

it("aviso reservado é cancelado se a conta suspende antes do envio", {
  timeout: 10_000,
}, async () => {
  const pessoa = await conta();
  const chegou = Promise.withResolvers<void>();
  const liberar = Promise.withResolvers<void>();
  const correioAvisos = criarCorreio({
    conexoes: ambiente.banco.conexoes,
    segredo: SEGREDO,
    provedor,
    remetente: REMETENTE,
    agora,
    registrar: () => {},
    conferirAviso: async () => {
      chegou.resolve();
      await liberar.promise;
      return true;
    },
  });
  await correioAvisos.enfileirar({
    tipo: "aviso",
    para: pessoa.email,
    conta: pessoa.titular,
    ocorrencia: crypto.randomUUID(),
    link: "https://exemplo.invalid/financas",
    cancelamento: "https://exemplo.invalid/cancelar-avisos?codigo=sintetico",
    assunto: "",
    texto: "",
  });
  const nome = `suspensao-sintetica-${crypto.randomUUID()}`;
  const suspensor = new pg.Client({
    ...ambiente.configuracao("app_migrator"),
    application_name: nome,
  });
  await suspensor.connect();
  let entrega: Promise<unknown> | undefined;
  let suspensao: Promise<unknown> | undefined;
  try {
    entrega = correioAvisos.despachar().then(
      () => null,
      (erro: unknown) => erro,
    );
    await chegou.promise;
    suspensao = suspensor
      .query(
        "UPDATE accounts SET deletion_requested_at = clock_timestamp(), deletion_due_at = clock_timestamp() + interval '7 days' WHERE owner_id = $1",
        [pessoa.titular],
      )
      .then(
        () => null,
        (erro: unknown) => erro,
      );
    await vi.waitFor(
      async () => {
        const [linha] = await ambiente.comoAdmin<{ esperando: boolean }>(
          "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock') AS esperando",
          [nome],
        );
        expect(linha?.esperando).toBe(true);
      },
      { timeout: 5_000 },
    );
    liberar.resolve();
    expect(await suspensao).toBeNull();
    expect(await entrega).toBeNull();
    expect(provedor.entregues).toHaveLength(0);
    expect(await fila()).toEqual([]);
  } finally {
    liberar.resolve();
    await suspensao;
    await suspensor.end();
    await entrega;
  }
});

it("a recuperação de conta ocupada adia um minuto sem gastar tentativa e outra sai", {
  timeout: 15_000,
}, async () => {
  const primeira = await conta();
  const segunda = await conta();
  await pedir(primeira.email);
  await pedir(segunda.email);
  await ambiente.comoAdmin(
    "UPDATE identity.email_outbox SET next_attempt_at = $2::timestamptz - interval '2 seconds' WHERE owner_id = $1",
    [primeira.titular, agora()],
  );
  const trava = await contaTravada(primeira.titular);
  let entrega: Promise<unknown> | undefined;
  try {
    entrega = correio()
      .despachar()
      .then(
        () => null,
        (erro: unknown) => erro,
      );
    await vi.waitFor(
      () =>
        expect(provedor.entregues.map(({ mensagem }) => mensagem.para)).toEqual([segunda.email]),
      { timeout: 5_000 },
    );
    expect(await entrega).toBeNull();
    const [guardada] = await ambiente.comoAdmin<{
      attempts: number;
      lease_until: Date | null;
      next_attempt_at: Date;
    }>(
      "SELECT attempts, lease_until, next_attempt_at FROM identity.email_outbox WHERE owner_id = $1",
      [primeira.titular],
    );
    expect(guardada?.attempts).toBe(0);
    expect(guardada?.lease_until).toBeNull();
    expect(guardada?.next_attempt_at.getTime()).toBeGreaterThanOrEqual(
      Date.parse(agora()) + 59_000,
    );
    await trava.conexao.query("COMMIT");
    adiantado += MINUTO + 1_000;
    await correio().despachar();
    expect(provedor.entregues.map(({ mensagem }) => mensagem.para)).toEqual([
      segunda.email,
      primeira.email,
    ]);
  } finally {
    await trava.conexao.query("ROLLBACK").catch(() => {});
    await trava.conexao.end();
    await entrega;
  }
});

it("a conferência final adia o aviso de conta presa e envia outro", {
  timeout: 15_000,
}, async () => {
  const primeira = await conta();
  const segunda = await conta();
  const chegou = Promise.withResolvers<void>();
  const liberar = Promise.withResolvers<void>();
  const filaDeAvisos = criarCorreio({
    conexoes: ambiente.banco.conexoes,
    segredo: SEGREDO,
    provedor,
    remetente: REMETENTE,
    agora,
    registrar: () => {},
    conferirAviso: async (_conexao, titular) => {
      if (titular === primeira.titular) {
        chegou.resolve();
        await liberar.promise;
      }
      return true;
    },
  });
  for (const pessoa of [primeira, segunda])
    await filaDeAvisos.enfileirar({
      tipo: "aviso",
      para: pessoa.email,
      conta: pessoa.titular,
      ocorrencia: crypto.randomUUID(),
      link: "https://exemplo.invalid/financas",
      cancelamento: "https://exemplo.invalid/cancelar-avisos?codigo=sintetico",
      assunto: "",
      texto: "",
    });
  await ambiente.comoAdmin(
    "UPDATE identity.email_outbox SET next_attempt_at = $2::timestamptz - interval '2 seconds' WHERE owner_id = $1",
    [primeira.titular, agora()],
  );
  const nome = `trava-sintetica-${crypto.randomUUID()}`;
  const conexao = new pg.Client({
    ...ambiente.configuracao("app_migrator"),
    application_name: nome,
  });
  await conexao.connect();
  let entrega: Promise<unknown> | undefined;
  let tomarConta: Promise<unknown> | undefined;
  try {
    await conexao.query("BEGIN");
    entrega = filaDeAvisos.despachar().then(
      () => null,
      (erro: unknown) => erro,
    );
    await chegou.promise;
    tomarConta = conexao
      .query("SELECT 1 FROM accounts WHERE owner_id = $1 FOR UPDATE", [primeira.titular])
      .then(
        () => null,
        (erro: unknown) => erro,
      );
    await vi.waitFor(
      async () => {
        const [linha] = await ambiente.comoAdmin<{ esperando: boolean }>(
          "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock') AS esperando",
          [nome],
        );
        expect(linha?.esperando).toBe(true);
      },
      { timeout: 5_000 },
    );
    liberar.resolve();
    expect(await tomarConta).toBeNull();
    await vi.waitFor(
      () =>
        expect(provedor.entregues.map(({ mensagem }) => mensagem.para)).toEqual([segunda.email]),
      { timeout: 5_000 },
    );
    expect(await entrega).toBeNull();
    const [guardada] = await ambiente.comoAdmin<{ attempts: number; lease_until: Date | null }>(
      "SELECT attempts, lease_until FROM identity.email_outbox WHERE owner_id = $1",
      [primeira.titular],
    );
    expect(guardada).toEqual({ attempts: 0, lease_until: null });
    await conexao.query("COMMIT");
    adiantado += MINUTO + 1_000;
    await filaDeAvisos.despachar();
    expect(provedor.entregues.map(({ mensagem }) => mensagem.para)).toEqual([
      segunda.email,
      primeira.email,
    ]);
  } finally {
    liberar.resolve();
    await tomarConta;
    await conexao.query("ROLLBACK").catch(() => {});
    await conexao.end();
    await entrega;
  }
});

it("aviso reservado não é enviado quando a conta deixa de existir", {
  timeout: 15_000,
}, async () => {
  const pessoa = await conta();
  const chegou = Promise.withResolvers<void>();
  const liberar = Promise.withResolvers<void>();
  const filaDeAvisos = criarCorreio({
    conexoes: ambiente.banco.conexoes,
    segredo: SEGREDO,
    provedor,
    remetente: REMETENTE,
    agora,
    registrar: () => {},
    conferirAviso: async () => {
      chegou.resolve();
      await liberar.promise;
      return true;
    },
  });
  await filaDeAvisos.enfileirar({
    tipo: "aviso",
    para: pessoa.email,
    conta: pessoa.titular,
    ocorrencia: crypto.randomUUID(),
    link: "https://exemplo.invalid/financas",
    cancelamento: "https://exemplo.invalid/cancelar-avisos?codigo=sintetico",
    assunto: "",
    texto: "",
  });
  const conexao = new pg.Client(ambiente.configuracao("app_migrator"));
  await conexao.connect();
  let entrega: Promise<unknown> | undefined;
  let apagar: Promise<unknown> | undefined;
  try {
    await conexao.query("BEGIN");
    const {
      rows: [processo],
    } = await conexao.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    if (!processo) throw new Error("Processo sintético ausente.");
    entrega = filaDeAvisos.despachar().then(
      () => null,
      (erro: unknown) => erro,
    );
    await chegou.promise;
    apagar = conexao.query("DELETE FROM accounts WHERE owner_id = $1", [pessoa.titular]).then(
      () => null,
      (erro: unknown) => erro,
    );
    await vi.waitFor(
      async () => {
        const [linha] = await ambiente.comoAdmin<{ esperando: boolean }>(
          "SELECT wait_event_type = 'Lock' AS esperando FROM pg_stat_activity WHERE pid = $1",
          [processo.pid],
        );
        expect(linha?.esperando).toBe(true);
      },
      { timeout: 5_000 },
    );
    liberar.resolve();
    expect(await apagar).toBeNull();
    await aguardarDependente(processo.pid);
    await conexao.query("COMMIT");
    expect(await entrega).toBeNull();
    expect(provedor.entregues).toEqual([]);
  } finally {
    liberar.resolve();
    await apagar;
    await conexao.query("ROLLBACK").catch(() => {});
    await conexao.end();
    await entrega;
  }
});

it("aviso de segurança ainda sai quando a conta está suspensa", async () => {
  const pessoa = await conta();
  await ambiente.comoAdmin(
    "UPDATE accounts SET deletion_requested_at = clock_timestamp(), deletion_due_at = clock_timestamp() + interval '7 days' WHERE owner_id = $1",
    [pessoa.titular],
  );
  await avisar(pessoa);
  await correio().despachar();
  expect(provedor.entregues.map(({ mensagem }) => mensagem.tipo)).toEqual(["senha_trocada"]);
});
