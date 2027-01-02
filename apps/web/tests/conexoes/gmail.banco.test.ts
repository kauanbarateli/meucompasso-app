import type { Id } from "@app/base/identificadores";
import { ESCOPO_DE_ENVIO_GMAIL } from "@app/conectores/google/envio-gmail";
import { ESCOPO_DE_LEITURA_GMAIL } from "@app/conectores/google/gmail";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import { afterEach, beforeEach, expect, it } from "vitest";
import { type Bancada, conta, montarBancada } from "./apoio.ts";

let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;
beforeEach(async () => {
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [],
  });
  bancada = await montarBancada(undefined, [
    provedorDoGoogle(google, google.transportar, undefined, false, true),
  ]);
});
afterEach(() => bancada?.fechar());
it("pede Gmail só na escolha por conta; recusa conserva Agenda e desligar não revoga", async () => {
  const pessoa = await bancada.pessoa();
  const inicial = await bancada.abrir(pessoa, "google");
  expect(new URL(inicial).searchParams.get("scope")).not.toContain(ESCOPO_DE_LEITURA_GMAIL);
  const ligada = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(inicial, { conta: conta("primeira") }),
  );
  const conexao = ligada.conexao as Id;
  const abrir = async () => {
    const resposta = await bancada.iniciarNaApi(pessoa, "google", conexao, undefined, "gmail");
    expect(resposta.status).toBe(200);
    return (await resposta.json()).data.endereco as string;
  };
  const primeiro = await abrir();
  expect(new URL(primeiro).searchParams.get("scope")).toContain(ESCOPO_DE_LEITURA_GMAIL);
  expect(
    (await bancada.concluir(pessoa, "google", google.decidir(primeiro, "recusar"))).resultado,
  ).toBe("recusado");
  expect((await bancada.contas(pessoa)).conexoes[0]?.permissoes).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: "consultar_eventos", concedida: true })]),
  );
  const parcial = await abrir();
  expect(
    (
      await bancada.concluir(
        pessoa,
        "google",
        google.decidir(parcial, { conta: conta("primeira"), escopos: [ESCOPO_DE_LEITURA_GMAIL] }),
      )
    ).resultado,
  ).toBe("recusado");
  expect((await bancada.contas(pessoa)).conexoes[0]?.permissoes).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: "consultar_eventos", concedida: true })]),
  );
  const segundo = await abrir();
  expect(
    (
      await bancada.concluir(
        pessoa,
        "google",
        google.decidir(segundo, { conta: conta("primeira") }),
      )
    ).resultado,
  ).toBe("conectado");
  const atual = (await bancada.contas(pessoa)).conexoes[0];
  expect(atual?.permissoes).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: "consultar_gmail", concedida: true })]),
  );
  const resposta = await bancada.api.tratar(
    new Request("http://localhost:3000/api/v1/comandos", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        cookie: pessoa.cookie,
        "x-app-account": pessoa.titular,
      },
      body: JSON.stringify({
        contract: "sync/v1",
        operation_id: bancada.ambiente.novoId(),
        entity_id: conexao,
        command: "desligarGmailDoGoogle",
        after: null,
        observed_version: atual?.version,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { gmail_enabled: { seen: true, next: false } },
      }),
    }),
  );
  expect((await resposta.json()).receipt.result).toBe("applied");
  const depois = (await bancada.contas(pessoa)).conexoes[0];
  expect(depois?.permissoes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "consultar_gmail", desligada: true }),
      expect.objectContaining({ id: "consultar_eventos", concedida: true }),
    ]),
  );
  expect(google.chamadas.revogar).toBe(0);
});

it("a recusa de enviar preserva a leitura da mesma conta", async () => {
  const pessoa = await bancada.pessoa();
  const inicial = await bancada.abrir(pessoa, "google");
  expect(new URL(inicial).searchParams.get("scope")).not.toContain(ESCOPO_DE_ENVIO_GMAIL);
  const ligada = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(inicial, { conta: conta("primeira") }),
  );
  const conexao = ligada.conexao as Id;
  const leitura = await bancada.abrir(pessoa, "google", conexao, "gmail");
  await bancada.concluir(pessoa, "google", google.decidir(leitura, { conta: conta("primeira") }));
  const envio = await bancada.abrir(pessoa, "google", conexao, "gmail_envio");
  expect(new URL(envio).searchParams.get("scope")).toContain(ESCOPO_DE_ENVIO_GMAIL);
  expect(
    (await bancada.concluir(pessoa, "google", google.decidir(envio, "recusar"))).resultado,
  ).toBe("recusado");
  const permissoes = (await bancada.contas(pessoa)).conexoes[0]?.permissoes;
  const permissao = permissoes?.find((item) => item.id === "consultar_gmail");
  expect(permissao).toMatchObject({ id: "consultar_gmail", concedida: true });
  expect(permissao).not.toHaveProperty("desligada");
});

it("desligamento durante autorização não deixa retorno parcial retirar a Agenda", async () => {
  const pessoa = await bancada.pessoa();
  const inicial = await bancada.abrir(pessoa, "google");
  const conexao = (
    await bancada.concluir(pessoa, "google", google.decidir(inicial, { conta: conta("primeira") }))
  ).conexao as Id;
  async function abrirGmail() {
    const resposta = await bancada.iniciarNaApi(pessoa, "google", conexao, undefined, "gmail");
    return (await resposta.json()).data.endereco as string;
  }
  const primeira = await abrirGmail();
  await bancada.concluir(pessoa, "google", google.decidir(primeira, { conta: conta("primeira") }));
  const pendente = await abrirGmail();
  const atual = (await bancada.contas(pessoa)).conexoes[0];
  const desligada = await bancada.api.tratar(
    new Request("http://localhost:3000/api/v1/comandos", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        cookie: pessoa.cookie,
        "x-app-account": pessoa.titular,
      },
      body: JSON.stringify({
        contract: "sync/v1",
        operation_id: bancada.ambiente.novoId(),
        entity_id: conexao,
        command: "desligarGmailDoGoogle",
        after: null,
        observed_version: atual?.version,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { gmail_enabled: { seen: true, next: false } },
      }),
    }),
  );
  expect((await desligada.json()).receipt.result).toBe("applied");
  const retorno = google.decidir(pendente, {
    conta: conta("primeira"),
    escopos: [ESCOPO_DE_LEITURA_GMAIL],
  });
  expect((await bancada.concluir(pessoa, "google", retorno)).resultado).toBe("recusado");
  expect((await bancada.contas(pessoa)).conexoes[0]?.permissoes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "consultar_eventos", concedida: true }),
      expect.objectContaining({ id: "consultar_gmail", desligada: true }),
    ]),
  );
});

it("desligar o envio preserva a leitura, e desligar o Gmail leva o envio junto", async () => {
  const pessoa = await bancada.pessoa();
  const inicial = await bancada.abrir(pessoa, "google");
  const conexao = (
    await bancada.concluir(pessoa, "google", google.decidir(inicial, { conta: conta("primeira") }))
  ).conexao as Id;
  const autorizar = async (finalidade: "gmail" | "gmail_envio") => {
    const endereco = await bancada.abrir(pessoa, "google", conexao, finalidade);
    await bancada.concluir(
      pessoa,
      "google",
      google.decidir(endereco, { conta: conta("primeira") }),
    );
  };
  await autorizar("gmail");
  await autorizar("gmail_envio");
  const desligar = async (command: string, campo: string) => {
    const atual = (await bancada.contas(pessoa)).conexoes[0];
    const resposta = await bancada.api.tratar(
      new Request("http://localhost:3000/api/v1/comandos", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: pessoa.cookie,
          "x-app-account": pessoa.titular,
        },
        body: JSON.stringify({
          contract: "sync/v1",
          operation_id: bancada.ambiente.novoId(),
          entity_id: conexao,
          command,
          after: null,
          observed_version: atual?.version,
          created_at: bancada.ambiente.relogio.agora(),
          changes: { [campo]: { seen: true, next: false } },
        }),
      }),
    );
    expect((await resposta.json()).receipt.result).toBe("applied");
    const permissoes = (await bancada.contas(pessoa)).conexoes[0]?.permissoes ?? [];
    return Object.fromEntries(permissoes.map((p) => [p.id, p.desligada === true]));
  };

  expect(await desligar("desligarEnvioDoGmailDoGoogle", "gmail_send_enabled")).toMatchObject({
    consultar_gmail: false,
    enviar_gmail: true,
  });

  await autorizar("gmail_envio");
  expect(await desligar("desligarGmailDoGoogle", "gmail_enabled")).toMatchObject({
    consultar_gmail: true,
    enviar_gmail: true,
    consultar_eventos: false,
  });
  expect(google.chamadas.revogar).toBe(0);
});
