import type { Id } from "@app/base/identificadores";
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
  bancada = await montarBancada(undefined, [provedorDoGoogle(google, google.transportar)]);
});
afterEach(() => bancada?.fechar());

it("pede Drive só para a conexão escolhida, conserva a Agenda e não aceita conexão de outra pessoa", async () => {
  const pessoa = await bancada.pessoa();
  const outra = await bancada.pessoa();
  const inicio = await bancada.abrir(pessoa, "google");
  expect(new URL(inicio).searchParams.get("scope")).not.toContain("drive.file");
  const { conexao } = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(inicio, { conta: conta("origem-a") }),
  );
  if (!conexao) throw new Error("Faltou conexão sintética.");

  const negado = await bancada.iniciarNaApi(outra, "google", conexao, undefined, "drive");
  expect(negado.status).toBe(404);
  const resposta = await bancada.iniciarNaApi(pessoa, "google", conexao, undefined, "drive");
  expect(resposta.status).toBe(200);
  const endereco = ((await resposta.json()) as { data: { endereco: string } }).data.endereco;
  const url = new URL(endereco);
  expect(url.searchParams.get("login_hint")).toBe("origem-a");
  expect(url.searchParams.get("scope")).toContain("https://www.googleapis.com/auth/drive.file");
  expect(url.searchParams.get("scope")).toContain(
    "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  );
  const resultado = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(endereco, { conta: conta("origem-a") }),
  );
  expect(resultado.conexao).toBe(conexao);
  const lida = (await bancada.contas(pessoa)).conexoes.find((item) => item.id === conexao);
  expect(lida?.permissoes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "consultar_drive", concedida: true }),
      expect.objectContaining({ id: "consultar_calendarios", concedida: true }),
    ]),
  );
  expect((await bancada.contas(outra)).conexoes).toEqual([]);
  if (!lida) throw new Error("Faltou conexão autorizada.");
  const desligar = async (quem: typeof pessoa, alvo = conexao) =>
    bancada.api.tratar(
      new Request("http://localhost:3000/api/v1/comandos", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          cookie: quem.cookie,
          "x-app-account": quem.titular,
        },
        body: JSON.stringify({
          contract: "sync/v1",
          command: "desligarDriveDoGoogle",
          operation_id: bancada.ambiente.novoId(),
          entity_id: alvo,
          observed_version: lida.version,
          after: null,
          created_at: bancada.ambiente.relogio.agora(),
          changes: { drive_enabled: { seen: true, next: false } },
        }),
      }),
    );
  const alheio = await desligar(outra);
  const corpoAlheio = await alheio.json();
  const ausente = await desligar(outra, bancada.ambiente.novoId());
  const corpoAusente = await ausente.json();
  expect(alheio.status).toBe(ausente.status);
  expect(corpoAusente.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  expect(corpoAlheio.receipt).toMatchObject({
    result: "rejected",
    code: corpoAusente.receipt.code,
  });
  const proprio = await desligar(pessoa);
  expect((await proprio.json()).receipt?.result).toBe("applied");
  const depois = (await bancada.contas(pessoa)).conexoes.find((item) => item.id === conexao);
  expect(depois?.permissoes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "consultar_drive", concedida: true, desligada: true }),
      expect.objectContaining({ id: "consultar_calendarios", concedida: true }),
    ]),
  );
});

it("trocar a identidade Google durante o pedido de Drive não transfere autorização entre três conexões", async () => {
  const pessoa = await bancada.pessoa();
  const ids: Id[] = [];
  for (const identidade of ["primeira", "segunda", "terceira"]) {
    const endereco = await bancada.abrir(pessoa, "google");
    const fim = await bancada.concluir(
      pessoa,
      "google",
      google.decidir(endereco, { conta: conta(identidade) }),
    );
    if (!fim.conexao) throw new Error("Faltou conexão sintética.");
    ids.push(fim.conexao);
  }
  const primeira = ids[0];
  if (!primeira) throw new Error("Faltou a primeira conexão.");
  const resposta = await bancada.iniciarNaApi(pessoa, "google", primeira, undefined, "drive");
  const endereco = ((await resposta.json()) as { data: { endereco: string } }).data.endereco;
  const fim = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(endereco, { conta: conta("segunda") }),
  );
  expect(fim.resultado).toBe("outra_identidade");
  const conexoes = (await bancada.contas(pessoa)).conexoes;
  expect(conexoes).toHaveLength(3);
  expect(
    conexoes.every((item) =>
      item.permissoes.some((p) => p.id === "consultar_calendarios" && p.concedida),
    ),
  ).toBe(true);
  expect(
    conexoes.every((item) =>
      item.permissoes.every((p) => p.id !== "consultar_drive" || !p.concedida),
    ),
  ).toBe(true);
});

it("o acesso amplo é opcional e não é anunciado quando a configuração está desligada", async () => {
  const pessoa = await bancada.pessoa();
  const inicio = await bancada.abrir(pessoa, "google");
  const conectada = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(inicio, { conta: conta("origem-a") }),
  );
  if (!conectada.conexao) throw new Error("Conexão ausente.");
  const resposta = await bancada.iniciarNaApi(
    pessoa,
    "google",
    conectada.conexao,
    undefined,
    "drive_amplo",
  );
  expect(resposta.status).toBe(404);
  expect(
    (await bancada.contas(pessoa)).conexoes[0]?.permissoes.some(
      (item) => item.id === "consultar_drive_amplo",
    ),
  ).toBe(false);
});
