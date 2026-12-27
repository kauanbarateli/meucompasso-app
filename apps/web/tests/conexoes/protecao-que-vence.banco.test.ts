/**
 * A proteção das revogações do Google vale enquanto vale o que a justifica, o que não foi
 * revogado não conta como feito, e começar autorização tem limite por sessão (LG-02).
 */
import type { Id } from "@app/base/identificadores";
import { fuso, instante } from "@app/base/tempo";
import { ESCOPO_DE_CALENDARIOS_GOOGLE } from "@app/conectores/google/calendarios";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AGENDA, type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

const GOOGLE = "google";
const MINUTO = 60_000;
let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;
/** Os acessos que chegaram ao provedor para revogar. */
let revogados: string[];

beforeEach(async () => {
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [],
  });
  revogados = [];
  const revogar = google.revogar;
  vi.spyOn(google, "revogar").mockImplementation(async (credencial, sinal) => {
    revogados.push(credencial.acesso);
    await revogar(credencial, sinal);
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

async function ligar(pessoa: Pessoa, identidade: string, reconectar?: Id) {
  const endereco = await bancada.abrir(pessoa, GOOGLE, reconectar);
  const volta = google.decidir(endereco, { conta: conta(identidade) });
  const fim = await bancada.concluir(pessoa, GOOGLE, volta);
  expect(fim.resultado).toBe("conectado");
  return fim.conexao as Id;
}

/** Liga e reconecta: o acesso anterior fica na fila para revogar. */
async function comAcessoAnterior(pessoa: Pessoa, identidade: string) {
  const id = await ligar(pessoa, identidade);
  const anterior = google.emitidas.filter((x) => x.includes("-acesso-")).at(-1) as string;
  await ligar(pessoa, identidade, id);
  return { id, anterior };
}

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

const naFila = (pessoa: Pessoa) =>
  bancada.ambiente.comoAdmin("SELECT id FROM connection_revocations WHERE owner_id = $1", [
    pessoa.titular,
  ]);

const naoFeitas = () =>
  bancada.registros.filter((r) => (r as { codigo: string }).codigo === "revogacao_nao_confirmada")
    .length;

const excluir = (pessoa: Pessoa) =>
  bancada.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    bancada.conexoes.prepararExclusao({
      banco,
      titular: pessoa.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: bancada.ambiente.relogio.agora(),
    }),
  );

it("a aba fechada de uma conta adia a revogação da outra só enquanto o pedido vale", async () => {
  const [a, b] = [await bancada.pessoa(), await bancada.pessoa()];
  await bancada.abrir(a, GOOGLE);
  const { id, anterior } = await comAcessoAnterior(b, "google-de-b");
  await desconectar(b, id);
  // Só a concessão anterior interessa: a revogação da própria conexão sai do ensaio.
  await bancada.ambiente.comoAdmin(
    "DELETE FROM jobs WHERE owner_id = $1 AND entity_type = 'revogarConexao'",
    [b.titular],
  );

  await bancada.executor.executar();
  expect(revogados).not.toContain(anterior);
  expect(await naFila(b)).toHaveLength(1);
  expect(naoFeitas()).toBe(0);

  bancada.ambiente.relogio.avancar(10 * MINUTO + 1);
  await bancada.executor.executar();
  expect(revogados).toContain(anterior);
  expect(await naFila(b)).toEqual([]);
  expect(naoFeitas()).toBe(0);
});

it("a exclusão de conta espera o pedido alheio vencer e revoga de fato", async () => {
  const [a, b] = [await bancada.pessoa(), await bancada.pessoa()];
  await bancada.abrir(a, GOOGLE);
  const { anterior } = await comAcessoAnterior(b, "google-de-b");

  expect(await excluir(b)).toBe(false);
  await bancada.executor.executar();
  expect(revogados).not.toContain(anterior);
  expect(await excluir(b)).toBe(false);

  bancada.ambiente.relogio.avancar(10 * MINUTO + 1);
  await bancada.executor.executar();
  expect(revogados).toContain(anterior);
  expect(await excluir(b)).toBe(true);
  expect(naoFeitas()).toBe(0);
});

it("pulada porque outra conexão protege, a revogação fica registrada como não feita", async () => {
  const [a, b] = [await bancada.pessoa(), await bancada.pessoa()];
  await ligar(a, "google-dos-dois");
  const { id, anterior } = await comAcessoAnterior(b, "google-dos-dois");
  await desconectar(b, id);
  await bancada.ambiente.comoAdmin(
    "DELETE FROM jobs WHERE owner_id = $1 AND entity_type = 'revogarConexao'",
    [b.titular],
  );

  await bancada.executor.executar();

  expect(revogados).not.toContain(anterior);
  expect(await naFila(b)).toEqual([]);
  expect(naoFeitas()).toBe(1);
});

it("o trabalho só barra logo depois de tomado, e só sem conexão ativa da identidade", async () => {
  const [a, b] = [await bancada.pessoa(), await bancada.pessoa()];
  await ligar(a, "google-ligado");
  const tomado = async (identidade: string) => {
    const [linha, trabalho] = [bancada.ambiente.novoId(), bancada.ambiente.novoId()];
    const agora = bancada.ambiente.relogio.agora();
    await bancada.ambiente.comoAdmin(
      `INSERT INTO connection_revocations (owner_id, id, service, external_id)
       VALUES ($1, $2, 'google', $3)`,
      [a.titular, linha, identidade],
    );
    await bancada.ambiente.comoAdmin(
      `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, connection_id, created_at,
         status, lease_until, attempts)
       VALUES ($1, $2, 'conexoes', 'revogarConcessaoDeConexao', $3, $3, $4, 'running', $5, 1)`,
      [
        a.titular,
        trabalho,
        linha,
        agora,
        instante(new Date(Date.parse(agora) + 5 * MINUTO).toISOString()),
      ],
    );
  };
  const comecar = async () => (await bancada.iniciarNaApi(b, GOOGLE)).status;

  await tomado("google-ligado");
  expect(await comecar()).toBe(200);

  await tomado("google-solto");
  expect(await comecar()).toBe(503);
  // Dois prazos da chamada (2 s no ensaio) depois de tomado, já não barra.
  bancada.ambiente.relogio.avancar(5_000);
  expect(await comecar()).toBe(200);
});

it("cada sessão começa até dez autorizações em dez minutos", async () => {
  const [a, b] = [await bancada.pessoa(), await bancada.pessoa()];
  const comecar = async (pessoa: Pessoa) => (await bancada.iniciarNaApi(pessoa, AGENDA)).status;

  for (let i = 0; i < 10; i += 1) expect(await comecar(a)).toBe(200);
  const recusa = await bancada.iniciarNaApi(a, AGENDA);
  expect(recusa.status).toBe(429);
  expect((await recusa.json()).error.code).toBe("muitas_tentativas");
  expect(await comecar(await a.entrarDeNovo())).toBe(200);
  expect(await comecar(b)).toBe(200);

  bancada.ambiente.relogio.avancar(10 * MINUTO);
  expect(await comecar(a)).toBe(200);
});
