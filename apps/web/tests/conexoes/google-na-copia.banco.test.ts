/**
 * MC11-03: os eventos das contas Google na cópia do Mac. O que sai do serviço sai do Mac na
 * sincronização seguinte, e a cópia é só da conta. Só dados sintéticos e simulador.
 */
import type { Id } from "@app/base/identificadores";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import { contaNoServidor } from "@app/conta/servidor";
import { criarApi } from "@app/servidor/api";
import { tarefasNoServidor } from "@app/tarefas/servidor";
import { ORIGEM } from "@app/testes/ambiente";
import { afterEach, beforeEach, expect, it } from "vitest";
import { exigidos } from "../../legal/textos.ts";
import { type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

/** A visão corta a janela pelo relógio do banco: as datas partem de hoje de verdade. */
const daquiA = (dias: number) =>
  new Date(Date.now() + dias * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;
/** O que a origem tem agora. Tirar um daqui é cancelá-lo no Google. */
let naOrigem: string[];
let autorizados: Set<string>;

beforeEach(async () => {
  naOrigem = ["e1", "e2"];
  autorizados = new Set();
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [{ id: "agenda", nome: "Agenda" }],
    eventos: () =>
      naOrigem.map((id) => ({
        id,
        summary: `Evento sintético ${id}`,
        start: { date: daquiA(2) },
        end: { date: daquiA(3) },
      })),
  });
  bancada = await montarBancada(
    undefined,
    [provedorDoGoogle(google, google.transportar)],
    async (contexto, calendario) => autorizados.has(`${contexto.titular}:${calendario}`),
  );
});
afterEach(() => bancada?.fechar());

async function pedir<T>(pessoa: Pessoa, caminho: string, corpo: object): Promise<T> {
  const api = criarApi({
    ...bancada.ambiente.fontes,
    aceitesExigidos: exigidos(),
    // O recebimento parte das tarefas: sem o módulo delas, a rota não existe.
    modulos: [contaNoServidor, tarefasNoServidor, bancada.conexoes.modulo],
  });
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/${caminho}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGEM,
        cookie: pessoa.cookie,
        "x-app-account": pessoa.titular,
      },
      body: JSON.stringify({ contract: "sync/v1", ...corpo }),
    }),
  );
  return (await resposta.json()) as T;
}

async function comandar(
  pessoa: Pessoa,
  id: Id,
  command: string,
  changes: Record<string, { seen: boolean; next: boolean }>,
  versao = 1,
) {
  const { receipt } = await pedir<{ receipt: { result: string } }>(pessoa, "comandos", {
    operation_id: bancada.ambiente.novoId(),
    entity_id: id,
    command,
    after: null,
    observed_version: versao,
    created_at: bancada.ambiente.relogio.agora(),
    changes,
  });
  expect(receipt.result).toBe("applied");
}

interface Pagina {
  status: string;
  cursor: string;
  changes: { type: string; entity_id: string; operation: string; fields?: object }[];
}

const receber = (pessoa: Pessoa, cursor: string | null): Promise<Pagina> =>
  pedir<Pagina>(pessoa, "sync/recebimento", {
    request_id: bancada.ambiente.novoId(),
    cursor,
    types: ["tarefa", "evento_google"],
  });

async function conectarComEventos(pessoa: Pessoa) {
  const url = await bancada.abrir(pessoa, "google");
  const { conexao } = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(url, { conta: conta() }),
  );
  if (!conexao) throw new Error("Faltou a conexão.");
  await bancada.executor.executar();
  const [calendario] = await bancada.ambiente.comoAdmin(
    "SELECT id FROM google_calendars WHERE owner_id = $1",
    [pessoa.titular],
  );
  await comandar(pessoa, calendario?.id as Id, "escolherCalendarioDoGoogle", {
    visible: { seen: false, next: true },
  });
  await bancada.executor.executar();
  return { conexao, calendario: calendario?.id as Id };
}

const doGoogle = ({ changes }: Pagina) => changes.filter(({ type }) => type === "evento_google");

it("os eventos vão para a cópia só do titular e saem dela quando a conta é desconectada", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const { conexao } = await conectarComEventos(a);

  const carga = await receber(a, null);
  expect(carga.status).toBe("ok");
  expect(doGoogle(carga)).toHaveLength(2);
  expect(doGoogle(carga)[0]).toMatchObject({
    operation: "upsert",
    fields: { connection_id: conexao, cancelled: false, recurrence: "[]" },
  });
  expect(doGoogle(await receber(b, null))).toEqual([]);

  await comandar(a, conexao, "desconectarServico", { connected: { seen: true, next: false } });
  await bancada.executor.executar();

  const depois = await receber(a, carga.cursor);
  expect(depois.status).toBe("ok");
  expect(doGoogle(depois).map(({ entity_id, operation }) => [entity_id, operation])).toEqual(
    expect.arrayContaining(doGoogle(carga).map(({ entity_id }) => [entity_id, "delete"])),
  );
});

it("o calendário que deixa de aparecer leva os eventos para fora da cópia", async () => {
  const a = await bancada.pessoa();
  const { calendario } = await conectarComEventos(a);
  const carga = await receber(a, null);
  expect(doGoogle(carga)).toHaveLength(2);

  await comandar(a, calendario, "escolherCalendarioDoGoogle", {
    visible: { seen: true, next: false },
  });

  const depois = doGoogle(await receber(a, carga.cursor));
  expect(depois.map(({ operation }) => operation)).toEqual(["delete", "delete"]);
});

it("o evento cancelado no Google sai da cópia na leitura seguinte, e só ele", async () => {
  const a = await bancada.pessoa();
  const { conexao } = await conectarComEventos(a);
  const carga = await receber(a, null);
  const cancelado = doGoogle(carga).find(
    ({ fields }) => (fields as { external_id?: string }).external_id === "e1",
  );

  // Enquanto o Mac está sem rede: a origem cancela, e o serviço lê a mudança.
  naOrigem = ["e2"];
  const pedido = await bancada.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/eventosDoGoogle?conexao=${conexao}&atualizar=true`, {
      headers: { cookie: a.cookie, "x-app-account": a.titular },
    }),
  );
  expect(pedido.status).toBe(200);
  await bancada.executor.executar();

  const depois = doGoogle(await receber(a, carga.cursor));
  expect(depois.map(({ entity_id, operation }) => [entity_id, operation])).toEqual([
    [cancelado?.entity_id, "delete"],
  ]);
});

it("o calendário oculto para transcrição sai da cópia e volta ao ser exibido", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const { calendario, conexao } = await conectarComEventos(a);
  autorizados.add(`${a.titular}:${calendario}`);
  const eventosDaAgenda = async () => {
    const resposta = await bancada.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/eventosDoGoogle?conexao=${conexao}`, {
        headers: { cookie: a.cookie, "x-app-account": a.titular },
      }),
    );
    expect(resposta.status).toBe(200);
    return (await resposta.json()).data;
  };
  expect(await eventosDaAgenda()).toHaveLength(2);
  const carga = await receber(a, null);
  const ids = doGoogle(carga).map(({ entity_id }) => entity_id);
  expect(ids).toHaveLength(2);

  await comandar(
    a,
    calendario,
    "escolherCalendarioDoGoogle",
    {
      visible: { seen: true, next: false },
    },
    2,
  );
  const ocultos = await receber(a, carga.cursor);
  expect(doGoogle(ocultos).map(({ entity_id, operation }) => [entity_id, operation])).toEqual(
    expect.arrayContaining(ids.map((id) => [id, "delete"])),
  );
  expect(doGoogle(await receber(a, null))).toEqual([]);
  expect(doGoogle(await receber(b, null))).toEqual([]);
  expect(await eventosDaAgenda()).toEqual([]);
  expect(
    await bancada.ambiente.comoAdmin(
      "SELECT id FROM google_events WHERE owner_id=$1 AND calendar_id=$2",
      [a.titular, calendario],
    ),
  ).toHaveLength(2);

  await comandar(
    a,
    calendario,
    "escolherCalendarioDoGoogle",
    {
      visible: { seen: false, next: true },
    },
    3,
  );
  const exibidos = await receber(a, ocultos.cursor);
  expect(await eventosDaAgenda()).toHaveLength(2);
  expect(doGoogle(exibidos).map(({ entity_id, operation }) => [entity_id, operation])).toEqual(
    expect.arrayContaining(ids.map((id) => [id, "upsert"])),
  );
});
