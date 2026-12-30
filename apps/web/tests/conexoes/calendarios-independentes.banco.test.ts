/** A falha de um calendário não segura os outros, e o atraso fica à vista (MC09-03). */
import type { Id } from "@app/base/identificadores";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import { afterEach, beforeEach, expect, it } from "vitest";
import { type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

const MINUTO = 60_000;

let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;
/** O Google não responde a este calendário. */
let foraDoAr: boolean;
/** Uma resposta que o serviço não consegue gravar: horário sem fuso nenhum. */
let ilegivel: boolean;
let autorizados: Set<string>;

beforeEach(async () => {
  foraDoAr = false;
  ilegivel = false;
  autorizados = new Set();
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [
      { id: "pessoal", nome: "Pessoal" },
      { id: "trabalho", nome: "Trabalho" },
    ],
    eventos: (_identidade, calendario) => [
      calendario === "trabalho" && ilegivel
        ? {
            id: "sem-fuso",
            start: { dateTime: "2026-10-01T10:00:00" },
            end: { dateTime: "2026-10-01T11:00:00" },
          }
        : {
            id: "dia",
            summary: "Sintético",
            start: { date: "2026-10-01" },
            end: { date: "2026-10-02" },
          },
    ],
  });
  bancada = await montarBancada(
    undefined,
    [
      provedorDoGoogle(google, async (pedido) =>
        foraDoAr && new URL(pedido.url).pathname.endsWith("/calendars/trabalho/events")
          ? new Response(null, { status: 503 })
          : google.transportar(pedido),
      ),
    ],
    async (contexto, calendario) => autorizados.has(`${contexto.titular}:${calendario}`),
  );
});
afterEach(() => bancada?.fechar());

const linhas = <T>(texto: string, valores: unknown[]) =>
  bancada.ambiente.comoAdmin<T>(texto, valores);

async function escolher(pessoa: Pessoa, calendario: Id) {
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
        entity_id: calendario,
        command: "escolherCalendarioDoGoogle",
        after: null,
        observed_version: 1,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { visible: { seen: false, next: true } },
      }),
    }),
  );
  expect((await resposta.json()).receipt.result).toBe("applied");
}

/** Conecta a conta, busca a lista e marca os dois calendários. */
async function conectar(pessoa: Pessoa, identidade = "conta-sintetica") {
  const url = await bancada.abrir(pessoa, "google");
  const { conexao } = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(url, { conta: conta(identidade) }),
  );
  if (!conexao) throw new Error("Faltou a conexão.");
  await bancada.executor.executar();
  const calendarios = await linhas<{ id: Id; external_id: string }>(
    "SELECT id, external_id FROM google_calendars WHERE owner_id=$1 AND connection_id=$2",
    [pessoa.titular, conexao],
  );
  const de = (externo: string) => {
    const achado = calendarios.find((c) => c.external_id === externo);
    if (!achado) throw new Error("Faltou o calendário.");
    return achado.id;
  };
  const ids = { pessoal: de("pessoal"), trabalho: de("trabalho") };
  await escolher(pessoa, ids.pessoal);
  await escolher(pessoa, ids.trabalho);
  return { conexao, ...ids };
}

const situacao = async (pessoa: Pessoa, calendario: Id) =>
  (
    await linhas<{ falhas: number; lido: boolean }>(
      "SELECT sync_failures AS falhas, synced_at IS NOT NULL AS lido FROM google_calendars WHERE owner_id=$1 AND id=$2",
      [pessoa.titular, calendario],
    )
  )[0];

/** Em quantos minutos o pedido vivo do calendário roda. */
async function espera(pessoa: Pessoa, calendario: Id) {
  const vivos = await linhas<{ run_at: Date }>(
    "SELECT run_at FROM jobs WHERE owner_id=$1 AND connection_id=$2 AND entity_type='sincronizarEventosDoGoogle' AND status='pending'",
    [pessoa.titular, calendario],
  );
  expect(vivos).toHaveLength(1);
  const agora = Date.parse(bancada.ambiente.relogio.agora());
  return ((vivos[0]?.run_at.getTime() ?? 0) - agora) / MINUTO;
}

async function passar(minutos: number) {
  bancada.ambiente.relogio.avancar(minutos * MINUTO);
  await bancada.executor.executar();
}

const atrasados = async (pessoa: Pessoa, conexao: string) =>
  (await bancada.contas(pessoa)).conexoes.find((c) => c.id === conexao)?.calendariosAtrasados;

it("a falha de um não segura o outro, a espera dele cresce e o atraso aparece", async () => {
  const pessoa = await bancada.pessoa();
  const outra = await bancada.pessoa();
  foraDoAr = true;
  const desde = bancada.ambiente.relogio.agora();
  const { conexao, pessoal, trabalho } = await conectar(pessoa);
  await bancada.executor.executar();

  expect(await situacao(pessoa, pessoal)).toEqual({ falhas: 0, lido: true });
  expect(await situacao(pessoa, trabalho)).toEqual({ falhas: 1, lido: false });
  expect(await espera(pessoa, trabalho)).toBe(1);
  expect(await atrasados(pessoa, conexao)).toEqual([{ nome: "Trabalho", desde }]);
  expect((await bancada.contas(outra)).conexoes).toEqual([]);

  await passar(1);
  expect((await situacao(pessoa, trabalho))?.falhas).toBe(2);
  expect(await espera(pessoa, trabalho)).toBe(5);

  foraDoAr = false;
  await passar(5);
  expect(await situacao(pessoa, trabalho)).toEqual({ falhas: 0, lido: true });
  expect(await atrasados(pessoa, conexao)).toBeUndefined();
});

it("erro que não é do Google aparece na primeira falha e não para o calendário de vez", async () => {
  const pessoa = await bancada.pessoa();
  ilegivel = true;
  const desde = bancada.ambiente.relogio.agora();
  const { conexao, pessoal, trabalho } = await conectar(pessoa);
  await bancada.executor.executar();
  expect(await situacao(pessoa, pessoal)).toEqual({ falhas: 0, lido: true });
  expect(await atrasados(pessoa, conexao)).toEqual([{ nome: "Trabalho", desde }]);

  // As outras sete tentativas da fila.
  for (const minutos of [1, 5, 15, 30, 60, 180, 360]) await passar(minutos);
  expect((await situacao(pessoa, trabalho))?.falhas).toBe(1);
  expect(await espera(pessoa, trabalho)).toBe(1);

  ilegivel = false;
  await passar(1);
  expect(await situacao(pessoa, trabalho)).toEqual({ falhas: 0, lido: true });
});

it("reconectar recomeça na hora só os calendários daquela conta", async () => {
  const pessoa = await bancada.pessoa();
  foraDoAr = true;
  const primeira = await conectar(pessoa);
  const segunda = await conectar(pessoa, "outra-conta");
  await bancada.executor.executar();
  await passar(1);
  await passar(5);
  expect((await situacao(pessoa, primeira.trabalho))?.falhas).toBe(3);
  expect((await situacao(pessoa, segunda.trabalho))?.falhas).toBe(3);

  const url = await bancada.abrir(pessoa, "google", primeira.conexao);
  await bancada.concluir(
    pessoa,
    "google",
    google.decidir(url, { conta: conta("conta-sintetica") }),
  );

  expect((await situacao(pessoa, primeira.trabalho))?.falhas).toBe(0);
  expect(await espera(pessoa, primeira.trabalho)).toBe(0);
  expect((await situacao(pessoa, segunda.trabalho))?.falhas).toBe(3);
  expect(await espera(pessoa, segunda.trabalho)).toBe(15);
});

it("calendário autorizado continua sincronizado ao ficar oculto", async () => {
  const pessoa = await bancada.pessoa();
  const { pessoal } = await conectar(pessoa);
  await bancada.executor.executar();
  autorizados.add(`${pessoa.titular}:${pessoal}`);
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
        entity_id: pessoal,
        command: "escolherCalendarioDoGoogle",
        after: null,
        observed_version: 2,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { visible: { seen: true, next: false } },
      }),
    }),
  );
  expect((await resposta.json()).receipt.result).toBe("applied");
  const eventos = await linhas<{ id: string }>(
    "SELECT id FROM google_events WHERE owner_id=$1 AND calendar_id=$2",
    [pessoa.titular, pessoal],
  );
  expect(eventos.length).toBeGreaterThan(0);
  await bancada.executor.executar();
  expect((await situacao(pessoa, pessoal))?.lido).toBe(true);
});
