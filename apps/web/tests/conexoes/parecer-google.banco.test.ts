import type { Id } from "@app/base/identificadores";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import { afterEach, beforeEach, expect, it } from "vitest";
import { type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

const GOOGLE = "google";
const MIN = 60_000;
let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;
let calendarios: { id: string; nome: string }[];
let transportar: (pedido: Request) => Promise<Response>;

beforeEach(async () => {
  calendarios = [
    { id: "um", nome: "Um" },
    { id: "dois", nome: "Dois" },
  ];
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => calendarios,
  });
  transportar = google.transportar;
  bancada = await montarBancada(undefined, [
    provedorDoGoogle(google, (pedido) => {
      return transportar(pedido);
    }),
  ]);
});
afterEach(() => bancada?.fechar());

async function autorizar(pessoa: Pessoa, id: string, alvo?: Id, escopos?: string[]) {
  const endereco = await bancada.abrir(pessoa, GOOGLE, alvo);
  const volta = google.decidir(endereco, { conta: conta(id), ...(escopos && { escopos }) });
  return bancada.concluir(pessoa, GOOGLE, volta);
}

async function listar(pessoa: Pessoa, conexao: Id) {
  const url = new URL("http://localhost:3000/api/v1/consultas/calendariosDoGoogle");
  url.searchParams.set("conexao", conexao);
  const resposta = await bancada.api.tratar(
    new Request(url, { headers: { cookie: pessoa.cookie, "x-app-account": pessoa.titular } }),
  );
  return (await resposta.json()).data as {
    id: Id;
    nome: string;
    visible: boolean;
    version: number;
  }[];
}

it("a reconexão de A com a identidade de B não revoga nem revela a conexão de B", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const deA = (await autorizar(a, "google-a")).conexao as Id;
  await autorizar(b, "google-b");
  await bancada.executor.executar();
  expect(await autorizar(a, "google-b", deA)).toEqual({
    resultado: "outra_identidade",
    conexao: deA,
  });
  await bancada.executor.executar();
  bancada.ambiente.relogio.avancar(59 * MIN);
  await bancada.executor.executar();
  expect(google.chamadas.revogar).toBe(0);
  expect((await bancada.contas(b)).conexoes[0]?.situacao).toBe("conectado");
  expect(JSON.stringify(await bancada.contas(a))).not.toContain("google-b");
});

it("repete a leitura passageiramente indisponível após a primeira espera", async () => {
  const p = await bancada.pessoa();
  transportar = async () => new Response(null, { status: 503 });
  const { conexao } = await autorizar(p, "google-a");
  await bancada.executor.executar();
  transportar = google.transportar;
  bancada.ambiente.relogio.avancar(MIN);
  await bancada.executor.executar();
  expect(await listar(p, conexao as Id)).toHaveLength(2);
});

it("renova na hora ao receber 401 da lista e a consulta novamente", async () => {
  const p = await bancada.pessoa();
  let primeiro = true;
  transportar = async (pedido) => {
    if (primeiro) {
      primeiro = false;
      return new Response(null, { status: 401 });
    }
    return google.transportar(pedido);
  };
  const { conexao } = await autorizar(p, "google-a");
  await bancada.executor.executar();
  await bancada.executor.executar();
  await bancada.executor.executar();
  expect(google.chamadas.renovar).toBeGreaterThan(0);
  expect(await listar(p, conexao as Id)).toHaveLength(2);
});

it("ao voltar a permitir a Agenda espera uma lista nova antes de anunciar a atualização", async () => {
  const p = await bancada.pessoa();
  const { conexao } = await autorizar(p, "google-a");
  await bancada.executor.executar();
  expect((await bancada.contas(p)).conexoes[0]?.atualizadaEm).not.toBeNull();
  await autorizar(p, "google-a", conexao as Id, ["openid", "email"]);
  await autorizar(p, "google-a", conexao as Id);
  expect((await bancada.contas(p)).conexoes[0]?.atualizadaEm).toBeNull();
  await bancada.executor.executar();
  expect((await bancada.contas(p)).conexoes[0]?.atualizadaEm).not.toBeNull();
});
