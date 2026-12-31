/**
 * A chamada que revoga no Google sai sem transação e sem trava abertas (LG-02, ADR 0043), e
 * nenhuma autorização Google começa enquanto ela está no ar.
 */
import type { Id } from "@app/base/identificadores";
import { ESCOPO_DE_CALENDARIOS_GOOGLE } from "@app/conectores/google/calendarios";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

const GOOGLE = "google";
let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;

beforeEach(async () => {
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [],
  });
  bancada = await montarBancada(undefined, [
    {
      servico: GOOGLE,
      nome: "Google",
      descricao: "Agenda",
      aceitaSomenteIdentidade: true,
      permissoes: [
        {
          id: "consultar_calendarios",
          nome: "Consultar a Agenda",
          escopos: [ESCOPO_DE_CALENDARIOS_GOOGLE],
          acesso: "consultar",
        },
      ],
      autorizador: google,
    },
  ]);
});
afterEach(() => bancada?.fechar());

/**
 * O que o banco vê enquanto o provedor responde, e o que outra pessoa consegue fazer. A trava
 * das concessões do Google só existe dentro de uma transação.
 */
function observarRevogacao(outra: Pessoa) {
  const visto: { travaDoGoogle: number; inicioDeOutra: number }[] = [];
  const revogar = google.revogar;
  vi.spyOn(google, "revogar").mockImplementation(async (credencial, sinal) => {
    const [estado] = await bancada.ambiente.comoAdmin<{ travaDoGoogle: number }>(
      `SELECT count(*)::int AS "travaDoGoogle"
         FROM pg_locks l JOIN pg_database d ON d.oid = l.database
        WHERE d.datname = current_database() AND l.locktype = 'advisory'
          AND l.classid = 1940641001 AND l.objid = 1`,
    );
    const inicio = await bancada.iniciarNaApi(outra, GOOGLE);
    visto.push({ ...(estado as { travaDoGoogle: number }), inicioDeOutra: inicio.status });
    await revogar(credencial, sinal);
  });
  return visto;
}

const livre = { travaDoGoogle: 0, inicioDeOutra: 503 };

async function desconectar(pessoa: Pessoa, id: Id) {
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
        command: "desconectarServico",
        after: null,
        observed_version: 1,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { connected: { seen: true, next: false } },
      }),
    }),
  );
  expect((await resposta.json()).receipt.result).toBe("applied");
}

async function ligar(pessoa: Pessoa, reconectar?: Id) {
  const endereco = await bancada.abrir(pessoa, GOOGLE, reconectar);
  const volta = google.decidir(endereco, { conta: conta("google-de-a") });
  const fim = await bancada.concluir(pessoa, GOOGLE, volta);
  expect(fim.resultado).toBe("conectado");
  return fim.conexao as Id;
}

it("a fila revoga a concessão sem transação aberta e grava o resultado depois", async () => {
  const [a, b] = [await bancada.pessoa(), await bancada.pessoa()];
  const id = await ligar(a);
  // A reconexão deixa a concessão anterior na fila; desconectada a conta, ela sai.
  await ligar(a, id);
  await desconectar(a, id);
  // Só o trabalho da concessão anterior chama o provedor neste ensaio.
  await bancada.ambiente.comoAdmin(
    "DELETE FROM jobs WHERE owner_id = $1 AND entity_type = 'revogarConexao'",
    [a.titular],
  );
  const naFila = () =>
    bancada.ambiente.comoAdmin("SELECT id FROM connection_revocations WHERE owner_id = $1", [
      a.titular,
    ]);
  expect(await naFila()).toHaveLength(1);
  const visto = observarRevogacao(b);

  await bancada.executor.executar();

  expect(visto).toEqual([livre]);
  expect(await naFila()).toEqual([]);
  // Terminada a revogação, a outra pessoa começa a dela.
  expect((await bancada.iniciarNaApi(b, GOOGLE)).status).toBe(200);
});

it("a troca sem identidade anota no pedido, fecha e só então revoga", async () => {
  const [a, b] = [await bancada.pessoa(), await bancada.pessoa()];
  const endereco = await bancada.abrir(a, GOOGLE);
  const volta = google.decidir(endereco, { conta: conta("google-de-a") });
  const trocar = google.trocar;
  vi.spyOn(google, "trocar").mockImplementationOnce(async (...argumentos) => {
    const troca = await trocar(...argumentos);
    if (troca.situacao !== "concedido") throw new Error("Faltou a credencial sintética.");
    const { acesso, renovacao, validadeSegundos } = troca;
    return { situacao: "identidade_indisponivel", acesso, renovacao, validadeSegundos };
  });
  const visto = observarRevogacao(b);

  expect((await bancada.concluir(a, GOOGLE, volta)).resultado).toBe("indisponivel");

  expect(visto).toEqual([livre]);
  expect(
    await bancada.ambiente.comoAdmin("SELECT id FROM connection_requests WHERE owner_id = $1", [
      a.titular,
    ]),
  ).toEqual([]);
  expect((await bancada.iniciarNaApi(b, GOOGLE)).status).toBe(200);
});
