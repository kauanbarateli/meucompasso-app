import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import type { Contexto } from "@app/servidor/modulo";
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

const naConta = <T>(pessoa: Pessoa, fazer: (contexto: Contexto) => Promise<T>) =>
  bancada.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    fazer({
      banco,
      titular: pessoa.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: bancada.ambiente.relogio.agora(),
    }),
  );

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

async function comandar(
  pessoa: Pessoa,
  id: Id,
  command: string,
  changes: object,
  observed_version = 1,
) {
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
        entity_id: id,
        command,
        after: null,
        observed_version,
        created_at: bancada.ambiente.relogio.agora(),
        changes,
      }),
    }),
  );
  return (await resposta.json()).receipt;
}
const marcar = (pessoa: Pessoa, id: Id) =>
  comandar(pessoa, id, "escolherCalendarioDoGoogle", { visible: { seen: false, next: true } });
const linhas = (pessoa: Pessoa) =>
  bancada.ambiente.comoAdmin(
    "SELECT external_id, name, visible FROM google_calendars WHERE owner_id = $1 ORDER BY external_id",
    [pessoa.titular],
  );

it("S4 trinta dias sem autorização: saem nomes, ficam escolhas, voltam ao reconectar", async () => {
  const p = await bancada.pessoa();
  const { conexao } = await autorizar(p, "g-a");
  await bancada.executor.executar();
  const um = (await listar(p, conexao as Id)).find((c) => c.nome === "Um");
  expect(await marcar(p, um?.id as Id)).toMatchObject({ result: "applied" });
  google.perder("g-a", "expirada");
  bancada.ambiente.relogio.avancar(59 * MIN);
  await bancada.executor.executar();
  expect((await bancada.contas(p)).conexoes[0]?.situacao).toBe("precisa_reconectar");
  expect(await listar(p, conexao as Id)).toEqual([]);
  bancada.ambiente.relogio.avancar(29 * 24 * 60 * MIN);
  await bancada.executor.executar();
  expect(await linhas(p)).toHaveLength(2);
  bancada.ambiente.relogio.avancar(2 * 24 * 60 * MIN);
  await bancada.executor.executar();
  expect(await linhas(p)).toEqual([{ external_id: "um", name: null, visible: true }]);
  const refeita = await p.entrarDeNovo();
  await autorizar(refeita, "g-a", conexao as Id);
  await bancada.executor.executar();
  expect(await listar(refeita, conexao as Id)).toMatchObject([
    { nome: "Dois", visible: false },
    { nome: "Um", visible: true, id: um?.id },
  ]);
});
