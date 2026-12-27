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
    provedorDoGoogle(google, google.transportar, undefined, false, false, true),
  ]);
});
afterEach(() => bancada?.fechar());

it("pede escrita apenas ao editar, preserva leitura na recusa e vincula à conta verificada", async () => {
  const pessoa = await bancada.pessoa();
  const outra = await bancada.pessoa();
  const inicio = await bancada.abrir(pessoa, "google");
  expect(new URL(inicio).searchParams.get("scope")).not.toContain("calendar.events.owned");
  const { conexao } = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(inicio, { conta: conta("origem-a") }),
  );
  if (!conexao) throw new Error("Faltou conexão sintética.");
  expect(
    (await bancada.iniciarNaApi(outra, "google", conexao, undefined, "agenda_editar")).status,
  ).toBe(404);
  const resposta = await bancada.iniciarNaApi(
    pessoa,
    "google",
    conexao,
    undefined,
    "agenda_editar",
  );
  expect(resposta.status).toBe(200);
  const endereco = ((await resposta.json()) as { data: { endereco: string } }).data.endereco;
  expect(new URL(endereco).searchParams.get("scope")).toContain("calendar.events.owned");
  const negada = await bancada.concluir(pessoa, "google", google.decidir(endereco, "recusar"));
  expect(negada.resultado).toBe("recusado");
  expect(
    (await bancada.contas(pessoa)).conexoes.find((item) => item.id === conexao)?.permissoes,
  ).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: "consultar_eventos", concedida: true })]),
  );
  const novo = await bancada.iniciarNaApi(pessoa, "google", conexao, undefined, "agenda_editar");
  const segundo = ((await novo.json()) as { data: { endereco: string } }).data.endereco;
  const incorreta = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(segundo, { conta: conta("outra-origem") }),
  );
  expect(incorreta.resultado).toBe("outra_identidade");
  expect((await bancada.contas(outra)).conexoes).toEqual([]);
});

it("desligar a Agenda com autorização de escrita aberta preserva o Drive e não religa a Agenda", async () => {
  const pessoa = await bancada.pessoa();
  const inicial = await bancada.abrir(pessoa, "google");
  const conexao = (
    await bancada.concluir(pessoa, "google", google.decidir(inicial, { conta: conta("origem-a") }))
  ).conexao;
  if (!conexao) throw new Error("Faltou conexão sintética.");
  const conexaoConfirmada = conexao;
  async function abrir(finalidade: "drive" | "agenda_editar") {
    const resposta = await bancada.iniciarNaApi(
      pessoa,
      "google",
      conexaoConfirmada,
      undefined,
      finalidade,
    );
    if (!resposta.ok) throw new Error("Não abriu autorização sintética.");
    return ((await resposta.json()) as { data: { endereco: string } }).data.endereco;
  }
  const drive = await abrir("drive");
  await bancada.concluir(pessoa, "google", google.decidir(drive, { conta: conta("origem-a") }));
  const pendente = await abrir("agenda_editar");
  const atual = (await bancada.contas(pessoa)).conexoes.find((item) => item.id === conexao);
  if (!atual) throw new Error("Faltou conexão sintética.");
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
        command: "desligarAgendaDoGoogle",
        after: null,
        observed_version: atual.version,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { agenda_enabled: { seen: true, next: false } },
      }),
    }),
  );
  expect((await desligada.json()).receipt.result).toBe("applied");
  await bancada.concluir(pessoa, "google", google.decidir(pendente, { conta: conta("origem-a") }));
  const permissoes = (await bancada.contas(pessoa)).conexoes.find(
    (item) => item.id === conexao,
  )?.permissoes;
  expect(permissoes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "consultar_drive", concedida: true }),
      expect.objectContaining({ id: "consultar_eventos", desligada: true }),
    ]),
  );
  expect(permissoes?.find((item) => item.id === "consultar_drive")?.desligada).not.toBe(true);
  expect(permissoes?.find((item) => item.id === "alterar_eventos")?.concedida ?? false).toBe(false);
});

it("sem conector de escrita, não oferece a permissão nem aceita essa finalidade", async () => {
  const pessoa = await bancada.pessoa();
  const inicial = await bancada.abrir(pessoa, "google");
  const conexao = (
    await bancada.concluir(pessoa, "google", google.decidir(inicial, { conta: conta("origem-a") }))
  ).conexao;
  if (!conexao) throw new Error("Faltou conexão sintética.");
  const semEscrita = await montarBancada(undefined, [provedorDoGoogle(google, google.transportar)]);
  try {
    const outra = await semEscrita.pessoa();
    const inicio = await semEscrita.abrir(outra, "google");
    const id = (
      await semEscrita.concluir(
        outra,
        "google",
        google.decidir(inicio, { conta: conta("origem-b") }),
      )
    ).conexao;
    if (!id) throw new Error("Faltou conexão sintética.");
    expect(
      (await semEscrita.contas(outra)).conexoes
        .find((item) => item.id === id)
        ?.permissoes.some((item) => item.id === "alterar_eventos"),
    ).toBe(false);
    expect(
      (await semEscrita.iniciarNaApi(outra, "google", id, undefined, "agenda_editar")).status,
    ).toBe(404);
  } finally {
    await semEscrita.fechar();
  }
});
