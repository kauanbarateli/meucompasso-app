/** Trabalhos reais entre contas; as origens e textos são sintéticos. */
import { randomBytes } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import {
  criarClickupNoServidor,
  origemDeTarefasClickUp,
  registrarAvisoClickUp,
} from "@app/clickup/servidor";
import { criarClickUpSimulado } from "@app/conectores/clickup/simulador";
import { criarServicoDeAvisosSimulado } from "@app/conectores/clickup/simulador-de-avisos";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { simularRegistroDeExclusoes } from "@app/conectores/simulador-exclusoes";
import { criarIaSimulada } from "@app/conectores/simulador-ia";
import { conexoesParaIa, criarConexoes, provedorDoGoogle } from "@app/conexoes/servidor";
import { aceitar } from "@app/conta/servidor";
import { documentoDoTexto } from "@app/notas/dominio";
import { criarReunioesNoServidor, type RegistroDeRetiradas } from "@app/reunioes/servidor";
import { criarApi } from "@app/servidor/api";
import type { Contexto, Ler, ModuloNoServidor } from "@app/servidor/modulo";
import { criarSegredos } from "@app/servidor/segredos";
import { criarExecutor } from "@app/servidor/trabalhos";
import { criarTarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import exemplo from "../../../contracts/timbro/v1/transcricao.exemplo.json" with { type: "json" };
import {
  abrirOperacoes,
  confirmada,
  detalhe,
} from "../../../packages/servidor/tests/operacoes-apoio.ts";
import { ligarAlteracaoDoClickUp } from "../servidor/alteracao-clickup.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { criarResumoComIa } from "../servidor/resumo-ia.ts";
import {
  frasesEm,
  identificadoresEm,
  linhasDe,
  tabelasComTitular,
} from "./acesso-cruzado-apoio.ts";
import { AGENDA, conta, montarBancada } from "./conexoes/apoio.ts";

// Cada caso prepara duas contas e compara todas as tabelas do titular.
vi.setConfig({ testTimeout: 120_000 });
const TEXTO = "Zircônio sintético exclusivo de A";
let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
let comeco: number;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
beforeEach(async () => {
  comeco = Date.parse(ambiente.relogio.agora());
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterEach(() => ambiente.relogio.avancar(comeco - Date.parse(ambiente.relogio.agora())));
afterAll(() => ambiente?.fechar());

type Titular = { titular: Id };
type Executar = () => Promise<void>;

async function enfileirar(
  banco: Ambiente,
  pessoa: Titular,
  modulo: string,
  tipo: string,
  alvo: Id,
  contaDaFila?: Id,
) {
  const id = banco.novoId();
  await banco.comoAdmin(
    "INSERT INTO jobs (owner_id,id,kind,entity_type,entity_id,created_at,connection_id) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    [
      pessoa.titular,
      id,
      modulo,
      tipo,
      alvo,
      banco.relogio.agora(),
      modulo === "conexoes" ? alvo : (contaDaFila ?? null),
    ],
  );
  return id;
}

/** A fila só recebe os dois trabalhos de B antes da prova positiva de A. */
async function comparar(
  banco: Ambiente,
  dona: Titular,
  outra: Titular,
  modulo: string,
  tipo: string,
  alvo: Id,
  executar: Executar,
  contaDaFila?: Id,
) {
  await banco.comoAdmin("DELETE FROM jobs WHERE owner_id=$1 OR owner_id=$2", [
    dona.titular,
    outra.titular,
  ]);
  const tabelas = await tabelasComTitular(banco);
  const antes = await linhasDe(banco, tabelas, dona.titular);
  const tabelasSemFila = tabelas.filter((tabela) => tabela !== "public.jobs");
  const antesDeB = await linhasDe(banco, tabelasSemFila, outra.titular);
  const idsDeB = new Set(identificadoresEm(JSON.stringify(antesDeB)));
  const textoDeBAntes = JSON.stringify(antesDeB);
  const alheio = await enfileirar(banco, outra, modulo, tipo, alvo, contaDaFila);
  const ausente = await enfileirar(banco, outra, modulo, tipo, banco.novoId(), contaDaFila);
  await executar();
  const situacao = (id: Id) =>
    banco.comoAdmin<{ status: string; error_type: string | null; error_code: string | null }>(
      "SELECT status,error_type,error_code FROM jobs WHERE owner_id=$1 AND id=$2",
      [outra.titular, id],
    );
  expect(await situacao(alheio)).toEqual([{ status: "done", error_type: null, error_code: null }]);
  expect(await situacao(alheio)).toEqual(await situacao(ausente));
  expect(await linhasDe(banco, tabelas, dona.titular)).toEqual(antes);
  const deB = JSON.stringify(await linhasDe(banco, tabelasSemFila, outra.titular));
  expect(deB).not.toContain(TEXTO);
  expect(deB).not.toContain(alvo);
  for (const id of new Set(identificadoresEm(JSON.stringify(antes))))
    if (!idsDeB.has(id)) expect(deB).not.toContain(id);
  for (const frase of frasesEm(antes))
    if (!textoDeBAntes.includes(frase)) expect(deB).not.toContain(frase);
}

async function executarProprio(
  banco: Ambiente,
  dona: Titular,
  modulo: string,
  tipo: string,
  alvo: Id,
  executar: Executar,
  contaDaFila?: Id,
) {
  const job = await enfileirar(banco, dona, modulo, tipo, alvo, contaDaFila);
  await executar();
  expect(
    await banco.comoAdmin(
      "SELECT status,error_type,error_code FROM jobs WHERE owner_id=$1 AND id=$2",
      [dona.titular, job],
    ),
  ).toEqual([{ status: "done", error_type: null, error_code: null }]);
}
const fila = (modulo: string) => () =>
  criarExecutor({
    ...ambiente.fontes,
    modulos: MODULOS.filter(({ id }) => id === modulo),
  }).executar();
const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));

it("financas.repeticao: B não gera contas da regra de A", async () => {
  const serie = ambiente.novoId();
  const criada = await a.comando("criarRepeticao", {
    entity_id: serie,
    changes: novos({
      name: TEXTO,
      amount_cents: 11990,
      frequency: "mensal",
      starts_on: "2026-03-18",
      until_on: null,
      alert_time: null,
    }),
  });
  expect(criada.corpo.receipt.result).toBe("applied");
  const executar = fila("financas");
  await comparar(ambiente, a, b, "financas", "repeticao", serie, executar);
  await executarProprio(ambiente, a, "financas", "repeticao", serie, executar);
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM bills WHERE owner_id=$1 AND series_id=$2", [
      a.titular,
      serie,
    ]),
  ).not.toEqual([]);
});

async function tarefaComAviso() {
  const id = ambiente.novoId();
  const tarefa = await a.comando("criarTarefa", {
    entity_id: id,
    changes: novos({ title: TEXTO, description: "", due_on: "2026-03-16", due_time: "17:00" }),
  });
  expect(tarefa.corpo.receipt.result).toBe("applied");
  const marcado = await a.comando("marcarAviso", {
    entity_id: id,
    changes: novos({ item_type: "tarefa", lead: "na_hora", hour: null }),
  });
  expect(marcado.corpo.receipt.result).toBe("applied");
  const [aviso] = await ambiente.comoAdmin<{ id: Id }>(
    "SELECT id FROM notices WHERE owner_id=$1 AND item_id=$2",
    [a.titular, id],
  );
  if (!aviso) throw new Error("Aviso sintético ausente.");
  return { tarefa: id, aviso: aviso.id };
}

it("avisos.aviso: B não toca o aviso de A", async () => {
  const { aviso } = await tarefaComAviso();
  ambiente.relogio.avancar(
    Date.parse("2026-03-16T20:00:00Z") - Date.parse(ambiente.relogio.agora()),
  );
  const executar = fila("avisos");
  await comparar(ambiente, a, b, "avisos", "aviso", aviso, executar);
  await executarProprio(ambiente, a, "avisos", "aviso", aviso, executar);
  const [lido] = await ambiente.comoAdmin<{ rang_at: Date | null }>(
    "SELECT rang_at FROM notices WHERE owner_id=$1 AND id=$2",
    [a.titular, aviso],
  );
  expect(lido?.rang_at).toBeInstanceOf(Date);
});

it("avisos.tarefa: B não remarca o aviso da tarefa de A", async () => {
  const { tarefa } = await tarefaComAviso();
  const alterada = await a.comando("editarTarefa", {
    entity_id: tarefa,
    observed_version: 1,
    changes: {
      due_on: { seen: "2026-03-16", next: "2026-03-16" },
      due_time: { seen: "17:00", next: "18:00" },
    },
  });
  expect(alterada.corpo.receipt.result).toBe("applied");
  const executar = fila("avisos");
  await comparar(ambiente, a, b, "avisos", "tarefa", tarefa, executar);
  await executarProprio(ambiente, a, "avisos", "tarefa", tarefa, executar);
  const avisos = await ambiente.comoAdmin<{ due_at: Date; canceled: boolean }>(
    "SELECT due_at,canceled FROM notices WHERE owner_id=$1 AND item_id=$2 AND NOT canceled",
    [a.titular, tarefa],
  );
  expect(avisos).toHaveLength(1);
  expect(avisos[0]?.canceled).toBe(false);
  expect(avisos[0]?.due_at.toISOString()).toBe("2026-03-16T21:00:00.000Z");
});

async function transcricao() {
  const id = ambiente.novoId();
  const conteudo = structuredClone(exemplo);
  conteudo.title = TEXTO;
  const fala = conteudo.utterances[0];
  if (!fala) throw new Error("Fala sintética ausente.");
  fala.text = TEXTO;
  const texto = JSON.stringify(conteudo);
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id,id,name,modified_at,channel) VALUES ($1,$2,$3,now(),'timbro')",
    [a.titular, id, TEXTO],
  );
  await ambiente.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id,id,content,stored_size) VALUES ($1,$2,$3::jsonb,$4)",
    [a.titular, id, texto, Buffer.byteLength(texto)],
  );
  return id;
}

it.each(["transcricao", "itemDoDrive"] as const)(
  "reunioes.%s: B não indexa a transcrição de A",
  async (tipo) => {
    const id = await transcricao();
    const executar = fila("reunioes");
    await comparar(ambiente, a, b, "reunioes", tipo, id, executar);
    await executarProprio(ambiente, a, "reunioes", tipo, id, executar);
    expect(
      await ambiente.comoAdmin(
        "SELECT id FROM meeting_search_entries WHERE owner_id=$1 AND transcript_id=$2",
        [a.titular, id],
      ),
    ).not.toEqual([]);
  },
);

it("reunioes.retirada: B não anota a retirada de A", async () => {
  const sessao = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO meeting_withdrawals (owner_id,session_id,withdrawn_at) VALUES ($1,$2,$3)",
    [a.titular, sessao, ambiente.relogio.agora()],
  );
  const anotadas: Parameters<RegistroDeRetiradas["registrar"]>[0][] = [];
  const modulo = criarReunioesNoServidor(undefined, undefined, undefined, {
    registro: {
      async registrar(exclusao) {
        anotadas.push(exclusao);
      },
    },
  });
  const executar = () => criarExecutor({ ...ambiente.fontes, modulos: [modulo] }).executar();
  await comparar(ambiente, a, b, "reunioes", "retirada", sessao, executar);
  expect(anotadas).toEqual([]);
  await executarProprio(ambiente, a, "reunioes", "retirada", sessao, executar);
  expect(anotadas).toContainEqual(
    expect.objectContaining({ owner_id: a.titular, session_id: sessao }),
  );
  const [lido] = await ambiente.comoAdmin<{ recorded_at: Date | null }>(
    "SELECT recorded_at FROM meeting_withdrawals WHERE owner_id=$1 AND session_id=$2",
    [a.titular, sessao],
  );
  expect(lido?.recorded_at).toBeInstanceOf(Date);
});

it("operacoes.operacao_externa: B não envia operação confirmada de A", async () => {
  const cena = await abrirOperacoes();
  try {
    const dona = await cena.ambiente.pessoa();
    const outra = await cena.ambiente.pessoa();
    const id = await confirmada(cena, dona);
    await comparar(cena.ambiente, dona, outra, "operacoes", "operacao_externa", id, cena.executar);
    expect(cena.simulador.chamadas).toHaveLength(0);
    expect(cena.simulador.gravacoes).toHaveLength(0);
    await executarProprio(cena.ambiente, dona, "operacoes", "operacao_externa", id, cena.executar);
    expect(cena.simulador.chamadas).toHaveLength(1);
    expect(cena.simulador.gravacoes).toHaveLength(1);
    expect(await detalhe(dona, id)).toMatchObject({ status: "done" });
  } finally {
    await cena.ambiente.fechar();
  }
});

it("conexoes.renovarConexao: B não renova a conexão de A", async () => {
  const bancada = await montarBancada();
  try {
    const dona = await bancada.pessoa();
    const outra = await bancada.pessoa();
    const ligada = await bancada.conectar(dona, AGENDA);
    if (!ligada.conexao) throw new Error("Conexão sintética ausente.");
    const id = ligada.conexao;
    bancada.ambiente.relogio.avancar(59 * 60_000);
    const chamadas = bancada.agenda.chamadas.renovar;
    const apagamentos = [...bancada.apagamentos];
    const executar = () => bancada.executor.executar();
    await comparar(bancada.ambiente, dona, outra, "conexoes", "renovarConexao", id, executar);
    expect(bancada.agenda.chamadas.renovar).toBe(chamadas);
    expect(bancada.apagamentos).toEqual(apagamentos);
    await executarProprio(bancada.ambiente, dona, "conexoes", "renovarConexao", id, executar);
    expect(bancada.agenda.chamadas.renovar).toBe(chamadas + 1);
  } finally {
    await bancada.fechar();
  }
});

async function desconectar(
  bancada: Awaited<ReturnType<typeof montarBancada>>,
  pessoa: Awaited<ReturnType<typeof bancada.pessoa>>,
  id: Id,
  versao = 1,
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
        command: "desconectarServico",
        after: null,
        observed_version: versao,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { connected: { seen: true, next: false } },
      }),
    }),
  );
  expect((await resposta.json()).receipt.result).toBe("applied");
}

it("conexoes.revogarConexao: B não revoga a conexão de A", async () => {
  const bancada = await montarBancada();
  try {
    const dona = await bancada.pessoa();
    const outra = await bancada.pessoa();
    const ligada = await bancada.conectar(dona, AGENDA);
    if (!ligada.conexao) throw new Error("Conexão sintética ausente.");
    const id = ligada.conexao;
    await desconectar(bancada, dona, id);
    const chamadas = bancada.agenda.chamadas.revogar;
    const apagamentos = [...bancada.apagamentos];
    const executar = () => bancada.executor.executar();
    await comparar(bancada.ambiente, dona, outra, "conexoes", "revogarConexao", id, executar);
    expect(bancada.agenda.chamadas.revogar).toBe(chamadas);
    expect(bancada.apagamentos).toEqual(apagamentos);
    await executarProprio(bancada.ambiente, dona, "conexoes", "revogarConexao", id, executar);
    expect(bancada.agenda.chamadas.revogar).toBe(chamadas + 1);
    expect((await bancada.contas(dona)).conexoes).toEqual([]);
  } finally {
    await bancada.fechar();
  }
});

it("conexoes.apagarCopiaDeConexao: B não apaga a cópia de A", async () => {
  const bancada = await montarBancada();
  try {
    const dona = await bancada.pessoa();
    const outra = await bancada.pessoa();
    const ligada = await bancada.conectar(dona, AGENDA, { conta: "conta-sintetica" });
    if (!ligada.conexao) throw new Error("Conexão sintética ausente.");
    const id = ligada.conexao;
    bancada.agenda.perder("conta-sintetica", "expirada");
    bancada.ambiente.relogio.avancar(59 * 60_000);
    await bancada.executor.executar();
    expect((await bancada.contas(dona)).conexoes[0]?.situacao).toBe("precisa_reconectar");
    bancada.ambiente.relogio.avancar(30 * 24 * 60 * 60_000);
    const antes = bancada.apagamentos.length;
    const executar = () => bancada.executor.executar();
    await comparar(bancada.ambiente, dona, outra, "conexoes", "apagarCopiaDeConexao", id, executar);
    expect(bancada.apagamentos).toHaveLength(antes);
    await executarProprio(bancada.ambiente, dona, "conexoes", "apagarCopiaDeConexao", id, executar);
    expect(bancada.apagamentos).toContainEqual({
      titular: dona.titular,
      conexao: id,
      permissoes: null,
    });
  } finally {
    await bancada.fechar();
  }
});

it("conexoes.revogarConcessaoDeConexao: B não revoga a concessão de A", async () => {
  const bancada = await montarBancada();
  try {
    const dona = await bancada.pessoa();
    const outra = await bancada.pessoa();
    const ligada = await bancada.conectar(dona, AGENDA);
    if (!ligada.conexao) throw new Error("Conexão sintética ausente.");
    const id = ligada.conexao;
    expect((await bancada.conectar(dona, AGENDA, { reconectar: id })).resultado).toBe("conectado");
    await desconectar(bancada, dona, id, 2);
    const [revogacao] = await bancada.ambiente.comoAdmin<{ id: Id }>(
      "SELECT id FROM connection_revocations WHERE owner_id=$1",
      [dona.titular],
    );
    if (!revogacao) throw new Error("Revogação sintética ausente.");
    const chamadas = bancada.agenda.chamadas.revogar;
    const apagamentos = [...bancada.apagamentos];
    const executar = () => bancada.executor.executar();
    await comparar(
      bancada.ambiente,
      dona,
      outra,
      "conexoes",
      "revogarConcessaoDeConexao",
      revogacao.id,
      executar,
    );
    expect(bancada.agenda.chamadas.revogar).toBe(chamadas);
    expect(bancada.apagamentos).toEqual(apagamentos);
    await executarProprio(
      bancada.ambiente,
      dona,
      "conexoes",
      "revogarConcessaoDeConexao",
      revogacao.id,
      executar,
    );
    expect(bancada.agenda.chamadas.revogar).toBe(chamadas + 1);
    expect(
      await bancada.ambiente.comoAdmin(
        "SELECT id FROM connection_revocations WHERE owner_id=$1 AND id=$2",
        [dona.titular, revogacao.id],
      ),
    ).toEqual([]);
  } finally {
    await bancada.fechar();
  }
});

async function montarGoogle() {
  let leituras = 0;
  const google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [{ id: "agenda-sintetica", nome: TEXTO }],
    eventos: () => [
      {
        id: "evento-sintetico",
        summary: TEXTO,
        start: { date: "2026-03-18" },
        end: { date: "2026-03-19" },
      },
    ],
  });
  const bancada = await montarBancada(undefined, [
    provedorDoGoogle(google, async (pedido) => {
      leituras++;
      return google.transportar(pedido);
    }),
  ]);
  const dona = await bancada.pessoa();
  const outra = await bancada.pessoa();
  const endereco = await bancada.abrir(dona, "google");
  const ligada = await bancada.concluir(
    dona,
    "google",
    google.decidir(endereco, { conta: conta("google-sintetico") }),
  );
  if (!ligada.conexao) throw new Error("Conexão Google sintética ausente.");
  return { bancada, dona, outra, conexao: ligada.conexao, leituras: () => leituras };
}

async function calendarioGoogle(cena: Awaited<ReturnType<typeof montarGoogle>>) {
  await cena.bancada.executor.executar();
  const [calendario] = await cena.bancada.ambiente.comoAdmin<{ id: Id }>(
    "SELECT id FROM google_calendars WHERE owner_id=$1 AND connection_id=$2",
    [cena.dona.titular, cena.conexao],
  );
  if (!calendario) throw new Error("Calendário sintético ausente.");
  const resposta = await cena.bancada.api.tratar(
    new Request("http://localhost:3000/api/v1/comandos", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        cookie: cena.dona.cookie,
        "x-app-account": cena.dona.titular,
      },
      body: JSON.stringify({
        contract: "sync/v1",
        operation_id: cena.bancada.ambiente.novoId(),
        entity_id: calendario.id,
        command: "escolherCalendarioDoGoogle",
        after: null,
        observed_version: 1,
        created_at: cena.bancada.ambiente.relogio.agora(),
        changes: { visible: { seen: false, next: true } },
      }),
    }),
  );
  expect((await resposta.json()).receipt.result).toBe("applied");
  return calendario.id;
}

it("conexoes.listarCalendariosDoGoogle: B não consulta a conexão de A", async () => {
  const c = await montarGoogle();
  try {
    const executar = () => c.bancada.executor.executar();
    const antes = c.leituras();
    await comparar(
      c.bancada.ambiente,
      c.dona,
      c.outra,
      "conexoes",
      "listarCalendariosDoGoogle",
      c.conexao,
      executar,
    );
    expect(c.leituras()).toBe(antes);
    await executarProprio(
      c.bancada.ambiente,
      c.dona,
      "conexoes",
      "listarCalendariosDoGoogle",
      c.conexao,
      executar,
    );
    expect(c.leituras()).toBeGreaterThan(antes);
    expect(
      await c.bancada.ambiente.comoAdmin(
        "SELECT name FROM google_calendars WHERE owner_id=$1 AND connection_id=$2",
        [c.dona.titular, c.conexao],
      ),
    ).toEqual([{ name: TEXTO }]);
  } finally {
    await c.bancada.fechar();
  }
});

it("conexoes.sincronizarEventosDoGoogle: B não lê eventos da agenda de A", async () => {
  const c = await montarGoogle();
  try {
    const calendario = await calendarioGoogle(c);
    const executar = () => c.bancada.executor.executar();
    const antes = c.leituras();
    await comparar(
      c.bancada.ambiente,
      c.dona,
      c.outra,
      "conexoes",
      "sincronizarEventosDoGoogle",
      calendario,
      executar,
    );
    expect(c.leituras()).toBe(antes);
    await executarProprio(
      c.bancada.ambiente,
      c.dona,
      "conexoes",
      "sincronizarEventosDoGoogle",
      calendario,
      executar,
    );
    expect(c.leituras()).toBeGreaterThan(antes);
    expect(
      await c.bancada.ambiente.comoAdmin(
        "SELECT title FROM google_events WHERE owner_id=$1 AND calendar_id=$2",
        [c.dona.titular, calendario],
      ),
    ).toEqual([{ title: TEXTO }]);
  } finally {
    await c.bancada.fechar();
  }
});

it("conexoes.verificarRetencaoSerieGoogle: B não apaga série antiga de A", async () => {
  const c = await montarGoogle();
  try {
    const calendario = await calendarioGoogle(c);
    const serie = c.bancada.ambiente.novoId();
    await c.bancada.ambiente.comoAdmin(
      "INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,recurrence,changed_at) VALUES ($1,$2,$3,'serie-sintetica',$4,'2020-01-01T10:00:00Z','2020-01-01T11:00:00Z',ARRAY['RRULE:FREQ=DAILY;UNTIL=20200102T100000Z'],now())",
      [c.dona.titular, serie, calendario, TEXTO],
    );
    const executar = () => c.bancada.executor.executar();
    const antes = c.leituras();
    await comparar(
      c.bancada.ambiente,
      c.dona,
      c.outra,
      "conexoes",
      "verificarRetencaoSerieGoogle",
      serie,
      executar,
    );
    expect(c.leituras()).toBe(antes);
    await executarProprio(
      c.bancada.ambiente,
      c.dona,
      "conexoes",
      "verificarRetencaoSerieGoogle",
      serie,
      executar,
    );
    expect(
      await c.bancada.ambiente.comoAdmin(
        "SELECT id FROM google_events WHERE owner_id=$1 AND id=$2",
        [c.dona.titular, serie],
      ),
    ).toEqual([]);
  } finally {
    await c.bancada.fechar();
  }
});

it("avisos.contaapagar: B não marca aviso da conta de A", async () => {
  const id = ambiente.novoId();
  const criada = await a.comando("criarContaAPagar", {
    entity_id: id,
    changes: novos({ name: TEXTO, amount_cents: 2300, due_on: "2026-03-17", alert_time: "17:00" }),
  });
  expect(criada.corpo.receipt.result).toBe("applied");
  const executar = fila("avisos");
  await comparar(ambiente, a, b, "avisos", "contaapagar", id, executar);
  await executarProprio(ambiente, a, "avisos", "contaapagar", id, executar);
  expect(
    await ambiente.comoAdmin(
      "SELECT id FROM notices WHERE owner_id=$1 AND item_id=$2 AND NOT canceled",
      [a.titular, id],
    ),
  ).not.toEqual([]);
});

it("avisos.propostadoassistente: B não marca aviso da proposta de A", async () => {
  const id = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO assistant_proposals (owner_id,id,origin,action,risk,input,dedupe_key,title,destination,state,created_at,changed_at,changed_channel) VALUES ($1,$2,'assistente','tarefas.criar','reversivel','{}'::jsonb,'sintetico',$3,'Tarefas','pendente',$4,$4,'web')",
    [a.titular, id, TEXTO, ambiente.relogio.agora()],
  );
  const executar = fila("avisos");
  await comparar(ambiente, a, b, "avisos", "propostadoassistente", id, executar);
  await executarProprio(ambiente, a, "avisos", "propostadoassistente", id, executar);
  expect(
    await ambiente.comoAdmin(
      "SELECT id FROM notices WHERE owner_id=$1 AND item_id=$2 AND NOT canceled",
      [a.titular, id],
    ),
  ).not.toEqual([]);
});

it("avisos.regrapessoal: B não marca aviso da regra de A", async () => {
  const id = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO personal_rules (owner_id,id,model,scope,status,notice,notice_at,armed_at,created_at,changed_at,changed_channel) VALUES ($1,$2,'reunioes.promessas','{}'::jsonb,'suspensa','suspensa',$3,$3,$3,$3,'web')",
    [a.titular, id, ambiente.relogio.agora()],
  );
  const executar = fila("avisos");
  await comparar(ambiente, a, b, "avisos", "regrapessoal", id, executar);
  await executarProprio(ambiente, a, "avisos", "regrapessoal", id, executar);
  expect(
    await ambiente.comoAdmin(
      "SELECT id FROM notices WHERE owner_id=$1 AND item_id=$2 AND NOT canceled",
      [a.titular, id],
    ),
  ).not.toEqual([]);
});

it.each(["conta", "modulo"] as const)("avisos.%s: B não reconcilia avisos de A", async (tipo) => {
  const { tarefa } = await tarefaComAviso();
  const alterada = await a.comando("editarTarefa", {
    entity_id: tarefa,
    observed_version: 1,
    changes: {
      due_on: { seen: "2026-03-16", next: "2026-03-16" },
      due_time: { seen: "17:00", next: "18:00" },
    },
  });
  expect(alterada.corpo.receipt.result).toBe("applied");
  const executar = fila("avisos");
  await comparar(ambiente, a, b, "avisos", tipo, a.titular, executar);
  await executarProprio(ambiente, a, "avisos", tipo, a.titular, executar);
  const avisos = await ambiente.comoAdmin<{ due_at: Date }>(
    "SELECT due_at FROM notices WHERE owner_id=$1 AND item_id=$2 AND NOT canceled",
    [a.titular, tarefa],
  );
  expect(avisos).toHaveLength(1);
  expect(avisos[0]?.due_at.toISOString()).toBe("2026-03-16T21:00:00.000Z");
});

/** A varredura de compromissos considera toda a agenda do titular, não só o id do sinal. */
async function compromisso(tipo: string) {
  const preferencia = await a.comando("criarPreferenciaDeAviso", {
    changes: novos({ item_type: "compromisso", enabled: true, lead: "10_minutos" }),
  });
  expect(preferencia.corpo.receipt.result).toBe("applied");
  const horario = {
    date: "2026-03-17",
    time: "10:00",
    time_zone: "America/Sao_Paulo",
    duration_minutes: 60,
  };
  if (tipo === "conexao" || tipo === "calendarioDoGoogle") {
    const conexao = ambiente.novoId();
    const calendario = ambiente.novoId();
    await ambiente.comoAdmin(
      "INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel) VALUES ($1,$2,'google','sintetica',$3,$4,$4,'web')",
      [a.titular, conexao, TEXTO, ambiente.relogio.agora()],
    );
    await ambiente.comoAdmin(
      "INSERT INTO connection_permissions (owner_id,connection_id,permission) VALUES ($1,$2,'consultar_eventos')",
      [a.titular, conexao],
    );
    await ambiente.comoAdmin(
      "INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,changed_at,changed_channel,synced_at) VALUES ($1,$2,$3,'sintetica',$4,true,$5,'web',$5)",
      [a.titular, calendario, conexao, TEXTO, ambiente.relogio.agora()],
    );
    await ambiente.comoAdmin(
      "INSERT INTO google_events (owner_id,id,calendar_id,external_id,ical_uid,title,self_response,start_at,end_at,start_zone,end_zone,changed_at) VALUES ($1,$2,$3,'sintetico','sintetico',$4,'accepted','2026-03-17T13:00:00Z','2026-03-17T14:00:00Z','America/Sao_Paulo','America/Sao_Paulo',$5)",
      [a.titular, ambiente.novoId(), calendario, TEXTO, ambiente.relogio.agora()],
    );
    return tipo === "conexao" ? conexao : calendario;
  }
  const id = ambiente.novoId();
  if (tipo === "reserva") {
    const tarefa = ambiente.novoId();
    const criada = await a.comando("criarTarefa", {
      entity_id: tarefa,
      changes: novos({ title: TEXTO, description: "", due_on: null }),
    });
    expect(criada.corpo.receipt.result).toBe("applied");
    const reserva = await a.comando("criarReserva", {
      entity_id: id,
      changes: novos({ task_id: tarefa, quando: horario }),
    });
    expect(reserva.corpo.receipt.result).toBe("applied");
  } else {
    const evento = await a.comando("criarEvento", {
      entity_id: id,
      changes: novos({
        title: TEXTO,
        category: "work",
        location: "",
        description: "",
        quando: { schedule: horario, recurrence: null },
      }),
    });
    expect(evento.corpo.receipt.result).toBe("applied");
  }
  return tipo === "compromissos" || tipo === "compromissos_adiante" ? a.titular : id;
}

it.each([
  "compromisso",
  "compromissos",
  "compromissos_adiante",
  "evento",
  "reserva",
  "conexao",
  "calendarioDoGoogle",
] as const)("avisos.%s: B não varre os compromissos de A", async (tipo) => {
  const id = await compromisso(tipo);
  const executar = fila("avisos");
  await comparar(ambiente, a, b, "avisos", tipo, id, executar);
  await executarProprio(ambiente, a, "avisos", tipo, id, executar);
  expect(
    await ambiente.comoAdmin(
      "SELECT id FROM notices WHERE owner_id=$1 AND item_type='compromisso' AND NOT canceled",
      [a.titular],
    ),
  ).not.toEqual([]);
});

it.each(["curso", "itemDoDrive", "nota", "obra", "projeto"] as const)(
  "busca.%s: B não indexa o registro de A",
  async (tipo) => {
    const id = ambiente.novoId();
    let indice: string = tipo;
    if (tipo === "itemDoDrive") {
      indice = "arquivo";
      await ambiente.comoAdmin(
        "INSERT INTO stored_objects (owner_id,id,purpose,original_name,created_at) VALUES ($1,$2,'drive_pdf',$3,now())",
        [a.titular, id, TEXTO],
      );
      await ambiente.comoAdmin(
        "INSERT INTO drive_entries (owner_id,id,object_id,name,origin,modified_at,channel) VALUES ($1,$2,$2,$3,'envio',now(),'web')",
        [a.titular, id, TEXTO],
      );
    } else {
      const comando = {
        curso: "aceitarCurso",
        nota: "criarNota",
        obra: "criarLivro",
        projeto: "criarProjeto",
      }[tipo];
      const campos = {
        curso: {
          state: JSON.stringify({ name: TEXTO, project_id: null, notebook_id: null, subjects: [] }),
          notebook_name: null,
        },
        nota: { title: TEXTO, content: documentoDoTexto(TEXTO), notebook_id: null },
        obra: { title: TEXTO, author: null, edition: null, page_count: 200, initial_page: 1 },
        projeto: { name: TEXTO },
      }[tipo];
      const criada = await a.comando(comando, { entity_id: id, changes: novos(campos) });
      expect(criada.corpo.receipt.result).toBe("applied");
    }
    const executar = fila("busca");
    await comparar(ambiente, a, b, "busca", tipo, id, executar);
    await executarProprio(ambiente, a, "busca", tipo, id, executar);
    expect(
      await ambiente.comoAdmin(
        "SELECT entity_id FROM search_entries WHERE owner_id=$1 AND entity_type=$2 AND entity_id=$3",
        [a.titular, indice, id],
      ),
    ).toEqual([{ entity_id: id }]);
  },
);

/** A montagem segue acesso-cruzado-clickup e liga também o serviço sintético de canais. */
async function montarClickup() {
  let banco: Ambiente;
  let conexoes: ReturnType<typeof criarConexoes>;
  let clickup: ModuloNoServidor;
  const tokens = new Map<Id, string>();
  const simulado = criarClickUpSimulado();
  const canais = criarServicoDeAvisosSimulado();
  const segredos = criarSegredos({ atual: 1, porNumero: new Map([[1, randomBytes(32)]]) });
  let chamadasDeCanal = 0;
  const servico = {
    async assegurar(id: string, sinal: AbortSignal) {
      chamadasDeCanal++;
      return canais.assegurar(id, sinal);
    },
  };
  const ids = { novo: () => banco.novoId() };
  const autorizadas = async (contexto: Contexto) =>
    (await conexoesParaIa(contexto))
      .filter((item) => item.servico === "clickup" && item.permissoes.includes("consultar_tarefas"))
      .map((item) => item.id);
  const portas = {
    servicoValido: async (contexto: Contexto, id: Id) => (await autorizadas(contexto)).includes(id),
    geracaoDoConteudo: (contexto: Contexto, alvo: { conexao: Id; permissao: string }) =>
      conexoes.geracaoDoConteudo(contexto, alvo),
    publicarConteudo: (...args: Parameters<typeof conexoes.publicarConteudo>) =>
      conexoes.publicarConteudo(...args),
    async comAcessoDoConector(
      ler: Ler,
      alvo: { conexao: Id; permissao: string },
      usar: (token: string, geracao: number) => Promise<void>,
    ) {
      const geracao = await ler((contexto) => conexoes.geracaoDoConteudo(contexto, alvo));
      const token = tokens.get(alvo.conexao);
      if (geracao === null || !token) return false;
      await usar(token, geracao);
      return true;
    },
    informarRevogacao: async () => false,
  };
  const ligacao = ligarAlteracaoDoClickUp({
    banco: {
      comoPessoa: (titular, trabalho) => banco.banco.comoPessoa(titular, trabalho),
      lerComoPessoa: (titular, trabalho) => banco.banco.lerComoPessoa(titular, trabalho),
    },
    conexoes: portas,
    portasDaCarga: portas,
    transportar: simulado.transportar,
    chave: "chave-sintetica",
    ids,
    agora: () => banco.relogio.agora(),
    relogio: async () => banco.relogio.agora(),
    area: () => clickup,
  });
  clickup = criarClickupNoServidor(autorizadas, {
    portas,
    ids,
    transportar: simulado.transportar,
    alteracao: { operacoes: ligacao.operacoes, contaQueAltera: ligacao.contaQueAltera },
    avisos: { segredos, servico },
  });
  const origem = origemDeTarefasClickUp(autorizadas, ligacao.operacoes);
  const trocas: Record<string, ModuloNoServidor> = {
    clickup,
    operacoes: ligacao.operacoes.modulo,
    tarefas: criarTarefasNoServidor([origem]),
  };
  const modulos = MODULOS.map((modulo) => trocas[modulo.id] ?? modulo);
  banco = await abrirAmbiente({ modulos, conta: CONTA });
  conexoes = criarConexoes({
    banco: banco.banco,
    conta: CONTA,
    provedores: [],
    segredos,
    chaveDosResumos: "chave-sintetica",
    relogio: banco.relogio,
    ids,
    retorno: () => "https://exemplo.invalid/retorno",
    registrar: () => {},
  });
  const dona = await banco.pessoa();
  const outra = await banco.pessoa();
  for (const pessoa of [dona, outra])
    await aceitar(banco.banco, pessoa.titular, { privacidade: 1, termos: 1 });
  async function conectar(pessoa: Pessoa, nome: string) {
    const conexao = banco.novoId();
    const token = `token-sintetico-${conexao}`;
    tokens.set(conexao, token);
    simulado.registrar(token, {
      workspace: "sintetico",
      identidade: "1",
      membrosDoEspaco: [{ id: 1, username: nome }],
      spaces: [{ id: "espaco", name: nome }],
      folders: {},
      lists: { espaco: [{ id: "lista", name: nome }] },
      tasks: [
        {
          id: "tarefa-sintetica",
          name: nome,
          description: nome,
          markdown_description: nome,
          space: { id: "espaco" },
          list: { id: "lista" },
          status: { status: "in progress", type: "custom" },
          date_updated: "100",
          url: "https://app.clickup.com/t/tarefa-sintetica",
          assignees: [{ id: 1, username: nome }],
        },
      ],
    });
    await banco.comoAdmin(
      "INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel) VALUES ($1,$2,'clickup',$3,$4,$5,$5,'web')",
      [pessoa.titular, conexao, conexao, nome, banco.relogio.agora()],
    );
    for (const permissao of ["consultar_tarefas", "alterar_tarefas"])
      await banco.comoAdmin(
        "INSERT INTO connection_permissions (owner_id,connection_id,permission) VALUES ($1,$2,$3)",
        [pessoa.titular, conexao, permissao],
      );
    return conexao;
  }
  const conexaoA = await conectar(dona, TEXTO);
  const conexaoB = await conectar(outra, "Conta B sintética");
  const executar = () => criarExecutor({ ...banco.fontes, modulos }).executar();
  const aplicar = async (nome: string, dados: Record<string, unknown>) => {
    const resultado = await dona.comando(nome, dados);
    expect(resultado.corpo.receipt, nome).toMatchObject({ result: "applied" });
    return resultado;
  };
  const descobrir = async () => {
    const id = banco.novoId();
    await aplicar("descobrirClickUp", {
      entity_id: id,
      changes: novos({ connection_id: conexaoA }),
    });
    return id;
  };
  const escolher = async () => {
    await descobrir();
    await executar();
    const catalogo = (await dona.consulta("catalogoClickUp", { conexao: conexaoA })).corpo.data;
    const espaco = catalogo.itens.find((item: { kind: string }) => item.kind === "space");
    if (!espaco) throw new Error("Espaço sintético ausente.");
    await aplicar("escolherListaClickUp", {
      entity_id: espaco.id,
      observed_version: espaco.version,
      changes: { selected: { seen: false, next: true } },
    });
  };
  const iniciarCarga = async () => {
    const id = banco.novoId();
    await aplicar("iniciarCargaClickUp", {
      entity_id: id,
      changes: novos({ connection_id: conexaoA, workspace_id: "sintetico" }),
    });
    return id;
  };
  const carregar = async () => {
    await escolher();
    await iniciarCarga();
    for (let i = 0; i < 4; i++) {
      await executar();
      banco.relogio.avancar(30_000);
    }
    const [canal] = await banco.comoAdmin<{ id: Id; health: string }>(
      "SELECT id,health FROM clickup_notice_channels WHERE owner_id=$1 AND connection_id=$2",
      [dona.titular, conexaoA],
    );
    const [tarefa] = await banco.comoAdmin<{ id: Id; version: number }>(
      "SELECT id,version FROM clickup_task_links WHERE owner_id=$1",
      [dona.titular],
    );
    if (!canal || !tarefa) throw new Error("Carga ou canal sintético ausente.");
    expect(canal.health).toBe("active");
    return { canal: canal.id, tarefa };
  };
  return {
    banco,
    dona,
    outra,
    conexaoA,
    conexaoB,
    executar,
    simulado,
    ids,
    portas,
    descobrir,
    escolher,
    iniciarCarga,
    carregar,
    aplicar,
    chamadasDeCanal: () => chamadasDeCanal,
  };
}

/** O ClickUp de B também está conectado; só A tem o alvo pedido. */
async function provarTrabalhoClickup(
  c: Awaited<ReturnType<typeof montarClickup>>,
  tipo: string,
  alvo: Id,
) {
  const pedidos = c.simulado.quantidadeDePedidos();
  const canais = c.chamadasDeCanal();
  await comparar(c.banco, c.dona, c.outra, "clickup", tipo, alvo, c.executar, c.conexaoB);
  expect(c.simulado.quantidadeDePedidos()).toBe(pedidos);
  expect(c.chamadasDeCanal()).toBe(canais);
  await executarProprio(c.banco, c.dona, "clickup", tipo, alvo, c.executar, c.conexaoA);
}

it("clickup.descobrirClickUp: B não descobre a conta de A", async () => {
  const c = await montarClickup();
  try {
    const descoberta = await c.descobrir();
    const pedidos = c.simulado.quantidadeDePedidos();
    await provarTrabalhoClickup(c, "descobrirClickUp", descoberta);
    expect(c.simulado.quantidadeDePedidos()).toBeGreaterThan(pedidos);
    const catalogo = (await c.dona.consulta("catalogoClickUp", { conexao: c.conexaoA })).corpo.data;
    expect(catalogo.itens).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: TEXTO })]),
    );
  } finally {
    await c.banco.fechar();
  }
});

it("clickup.carregarTarefasClickUp: B não carrega tarefas da conta de A", async () => {
  const c = await montarClickup();
  try {
    await c.escolher();
    const carga = await c.iniciarCarga();
    const pedidos = c.simulado.quantidadeDePedidos();
    await provarTrabalhoClickup(c, "carregarTarefasClickUp", carga);
    expect(c.simulado.quantidadeDePedidos()).toBeGreaterThan(pedidos);
    expect(
      await c.banco.comoAdmin(
        "SELECT task_id FROM clickup_task_access WHERE owner_id=$1 AND connection_id=$2",
        [c.dona.titular, c.conexaoA],
      ),
    ).not.toEqual([]);
  } finally {
    await c.banco.fechar();
  }
});

it("clickup.conferirTarefaClickUp: B não confere tarefa da conta de A", async () => {
  const c = await montarClickup();
  try {
    const { tarefa } = await c.carregar();
    await c.aplicar("conferirTarefaClickUp", {
      entity_id: tarefa.id,
      observed_version: tarefa.version,
      changes: { check: { seen: null, next: { requested: true } } },
    });
    const pedidos = c.simulado.quantidadeDePedidos();
    await provarTrabalhoClickup(c, "conferirTarefaClickUp", tarefa.id);
    expect(c.simulado.quantidadeDePedidos()).toBeGreaterThan(pedidos);
    const [lida] = await c.banco.comoAdmin<{ conferida: string | null }>(
      "SELECT content->>'conferidaEm' AS conferida FROM clickup_task_access WHERE owner_id=$1 AND task_id=$2 AND connection_id=$3",
      [c.dona.titular, tarefa.id, c.conexaoA],
    );
    expect(lida?.conferida).toEqual(expect.any(String));
  } finally {
    await c.banco.fechar();
  }
});

it("clickup.conferirAvisoClickUp: B não processa aviso do canal de A", async () => {
  const c = await montarClickup();
  try {
    const { canal } = await c.carregar();
    c.banco.relogio.avancar(61_000);
    const registrado = await c.banco.banco.comoPessoa(c.dona.titular, (banco) =>
      registrarAvisoClickUp(
        {
          banco,
          titular: c.dona.titular,
          fuso: fuso("America/Sao_Paulo"),
          agora: c.banco.relogio.agora(),
        },
        c.ids,
        c.portas,
        canal,
        { evento: "evento-sintetico", tarefa: "tarefa-sintetica", sequencia: 1 },
      ),
    );
    expect(registrado).toBe("gravado");
    await provarTrabalhoClickup(c, "conferirAvisoClickUp", canal);
    expect(
      await c.banco.comoAdmin(
        "SELECT task_id FROM clickup_notice_pending WHERE owner_id=$1 AND channel_id=$2",
        [c.dona.titular, canal],
      ),
    ).toEqual([]);
    expect(
      await c.banco.comoAdmin(
        "SELECT id FROM jobs WHERE owner_id=$1 AND kind='clickup' AND entity_type='carregarTarefasClickUp'",
        [c.dona.titular],
      ),
    ).not.toEqual([]);
  } finally {
    await c.banco.fechar();
  }
});

it("clickup.conferirPeriodicaClickUp: B não assegura o canal de A", async () => {
  const c = await montarClickup();
  try {
    await c.escolher();
    await c.iniciarCarga();
    const [canal] = await c.banco.comoAdmin<{ id: Id; health: string }>(
      "SELECT id,health FROM clickup_notice_channels WHERE owner_id=$1 AND connection_id=$2",
      [c.dona.titular, c.conexaoA],
    );
    if (!canal) throw new Error("Canal sintético ausente.");
    expect(canal.health).toBe("suspended");
    const chamadas = c.chamadasDeCanal();
    await provarTrabalhoClickup(c, "conferirPeriodicaClickUp", canal.id);
    expect(c.chamadasDeCanal()).toBe(chamadas + 1);
    expect(
      await c.banco.comoAdmin(
        "SELECT health FROM clickup_notice_channels WHERE owner_id=$1 AND id=$2",
        [c.dona.titular, canal.id],
      ),
    ).toEqual([{ health: "active" }]);
  } finally {
    await c.banco.fechar();
  }
});

/** Duas contas autorizadas; só A possui a reunião e a marca de exclusão. */
async function montarAssistente() {
  const banco = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const dona = await banco.pessoa({ fuso: "America/Sao_Paulo" });
  const outra = await banco.pessoa({ fuso: "America/Sao_Paulo" });
  const simulador = criarIaSimulada();
  const registro = simularRegistroDeExclusoes();
  const ia = criarResumoComIa(
    {
      banco: banco.banco,
      conta: CONTA,
      aceitesExigidos: {},
      relogio: banco.relogio,
      ids: banco.fontes.ids,
      configuracao: {
        fornecedor: "Simulador",
        retencao: "Nenhuma",
        politica: "teste-1",
        tetoEmCentavos: 1000,
        provedor: simulador,
      },
    },
    registro,
  );
  const base: ModuloNoServidor[] = [
    ...MODULOS.filter(({ id }) => id !== "reunioes" && id !== "assistente"),
    criarReunioesNoServidor(ia.prever),
  ];
  const modulos: ModuloNoServidor[] = [
    ...base,
    ia.moduloComPerguntas({ modulos: base, ids: banco.fontes.ids, seguidores: () => modulos }),
  ];
  const api = criarApi({ ...banco.fontes, modulos });
  const executar = () =>
    criarExecutor({
      ...banco.fontes,
      modulos: modulos.filter(({ id }) => id === "assistente"),
    }).executar();
  const comando = async (pessoa: Pessoa, nome: string, dados: Record<string, unknown>) => {
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(pessoa.envelope(nome, dados)),
      }),
    );
    const corpo = await resposta.json();
    expect(corpo.receipt, nome).toMatchObject({ result: "applied" });
    return corpo.receipt;
  };
  const consultar = async (nome: string, documento: Id) => {
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/${nome}?id=${documento}&estimate=1`, {
        headers: dona.cabecalhos,
      }),
    );
    const corpo = await resposta.json();
    expect(resposta.status).toBe(200);
    return corpo.data;
  };
  async function autorizarEPrepararRegra(pessoa: Pessoa) {
    const conexao = banco.novoId();
    const calendario = banco.novoId();
    await banco.comoAdmin(
      "INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel) VALUES ($1,$2,'google','sintetico','Conta sintética',now(),now(),'web')",
      [pessoa.titular, conexao],
    );
    await banco.comoAdmin(
      "INSERT INTO connection_permissions (owner_id,connection_id,permission) VALUES ($1,$2,'consultar_eventos')",
      [pessoa.titular, conexao],
    );
    await banco.comoAdmin(
      "INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,changed_at,changed_channel) VALUES ($1,$2,$3,'sintetico','Trabalho',now(),'web')",
      [pessoa.titular, calendario, conexao],
    );
    await comando(pessoa, "autorizarFonteDaIa", {
      changes: novos({ source: { module: "arquivos" }, policy: "teste-1" }),
    });
    await comando(pessoa, "criarRegraPessoal", {
      changes: novos({
        model: "reunioes.promessas",
        scope: JSON.stringify({ calendar_id: calendario, name: "pessoa", tasks: "all" }),
      }),
    });
    return calendario;
  }
  const calendario = await autorizarEPrepararRegra(dona);
  await autorizarEPrepararRegra(outra);
  const documento = banco.novoId();
  const transcricao = {
    revision: 1,
    startedAt: "2026-03-16T13:00:00Z",
    speakers: [{ id: "pessoa", label: "Pessoa", labelStatus: "confirmed" }],
    utterances: [
      {
        id: banco.novoId(),
        speakerId: "pessoa",
        startMs: 0,
        endMs: 500,
        text: `Envio ${TEXTO} amanhã`,
        flags: [],
      },
    ],
  };
  const texto = JSON.stringify(transcricao);
  await banco.comoAdmin(
    "INSERT INTO drive_entries (owner_id,id,name,modified_at,channel) VALUES ($1,$2,$3,now(),'timbro')",
    [dona.titular, documento, TEXTO],
  );
  await banco.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id,id,content,stored_size) VALUES ($1,$2,$3::jsonb,$4)",
    [dona.titular, documento, texto, Buffer.byteLength(texto)],
  );
  await banco.comoAdmin(
    "INSERT INTO meeting_event_links (owner_id,document_id,calendar_id,occurrence_key,occurrence_version,starts_at,ends_at,changed_at,changed_channel) VALUES ($1,$2,$3,$4,'1','2026-03-16T13:00:00Z','2026-03-16T14:00:00Z',now(),'web')",
    [dona.titular, documento, calendario, documento],
  );
  const pedir = async (tipo: "resumo_reuniao" | "tarefas_reuniao") => {
    const resumo = tipo === "resumo_reuniao";
    const estado = await consultar(resumo ? "resumoDaReuniao" : "sugestoesDaReuniao", documento);
    await comando(dona, resumo ? "gerarResumoDaReuniao" : "procurarTarefasNaReuniao", {
      entity_id: documento,
      changes: novos({
        revision: estado.revision,
        [resumo ? "summary_version" : "search_version"]: estado.version,
        estimated_cents: estado.estimated_cents,
      }),
    });
    const [job] = await banco.comoAdmin<{ entity_id: Id }>(
      "SELECT entity_id FROM jobs WHERE owner_id=$1 AND kind='assistente' AND entity_type=$2 AND status='pending'",
      [dona.titular, tipo],
    );
    if (!job) throw new Error(`Trabalho ${tipo} ausente.`);
    return job.entity_id;
  };
  const chegada = () =>
    banco.banco.comoPessoa(dona.titular, (conexao) =>
      ia.aoChegarTranscricao(
        {
          banco: conexao,
          titular: dona.titular,
          fuso: fuso("America/Sao_Paulo"),
          agora: banco.relogio.agora(),
        },
        documento,
      ),
    );
  const prepararProcuraRegra = async () => {
    const modelo = base.find(({ id }) => id === "reunioes")?.regras?.[0];
    if (!modelo) throw new Error("Modelo de regra ausente.");
    await banco.banco.comoPessoa(dona.titular, async (conexao) => {
      const contexto = {
        banco: conexao,
        titular: dona.titular,
        fuso: fuso("America/Sao_Paulo"),
        agora: banco.relogio.agora(),
      };
      const falas = await modelo.trechosDoEscopo(
        contexto,
        { calendar_id: calendario, name: "pessoa", tasks: "all" },
        documento,
      );
      expect(falas.length).toBeGreaterThan(0);
      await modelo.analisar(contexto, documento, 1, banco.novoId, falas);
    });
  };
  return {
    banco,
    dona,
    outra,
    simulador,
    registro,
    executar,
    documento,
    pedir,
    chegada,
    prepararProcuraRegra,
  };
}

async function provarAssistente(
  c: Awaited<ReturnType<typeof montarAssistente>>,
  tipo: string,
  alvo: Id,
) {
  const chamadas = c.simulador.chamadas.length;
  const anotacoes = c.registro.anotadas.length;
  await comparar(c.banco, c.dona, c.outra, "assistente", tipo, alvo, c.executar);
  expect(c.simulador.chamadas).toHaveLength(chamadas);
  expect(c.registro.anotadas).toHaveLength(anotacoes);
  await executarProprio(c.banco, c.dona, "assistente", tipo, alvo, c.executar);
}

it.each(["resumo_reuniao", "tarefas_reuniao"] as const)(
  "assistente.%s: B não envia a reunião de A à IA",
  async (tipo) => {
    const c = await montarAssistente();
    try {
      const pedido = await c.pedir(tipo);
      await provarAssistente(c, tipo, pedido);
      expect(c.simulador.chamadas).toHaveLength(1);
      expect(JSON.stringify(c.simulador.chamadas[0])).toContain(TEXTO);
      const tabela =
        tipo === "resumo_reuniao" ? "meeting_summary_state" : "meeting_suggestion_state";
      expect(
        await c.banco.comoAdmin(`SELECT status FROM ${tabela} WHERE owner_id=$1 AND id=$2`, [
          c.dona.titular,
          c.documento,
        ]),
      ).toEqual([{ status: "pronto" }]);
    } finally {
      await c.banco.fechar();
    }
  },
);

it("assistente.regra_reuniao: B não analisa a reunião de A", async () => {
  const c = await montarAssistente();
  try {
    await c.chegada();
    await provarAssistente(c, "regra_reuniao", c.documento);
    expect(c.simulador.chamadas).toHaveLength(1);
    expect(JSON.stringify(c.simulador.chamadas[0])).toContain(TEXTO);
    expect(
      await c.banco.comoAdmin("SELECT title FROM tasks WHERE owner_id=$1 AND deleted_at IS NULL", [
        c.dona.titular,
      ]),
    ).toEqual([{ title: `Envio ${TEXTO} amanhã` }]);
  } finally {
    await c.banco.fechar();
  }
});

it("assistente.tarefas_regra: B não envia a reunião de A à IA", async () => {
  const c = await montarAssistente();
  try {
    await c.prepararProcuraRegra();
    const [job] = await c.banco.comoAdmin<{ entity_id: Id }>(
      "SELECT entity_id FROM jobs WHERE owner_id=$1 AND kind='assistente' AND entity_type='tarefas_regra' AND status='pending'",
      [c.dona.titular],
    );
    if (!job) throw new Error("Procura da regra ausente.");
    await provarAssistente(c, "tarefas_regra", job.entity_id);
    expect(c.simulador.chamadas).toHaveLength(1);
    expect(JSON.stringify(c.simulador.chamadas[0])).toContain(TEXTO);
    expect(
      await c.banco.comoAdmin(
        "SELECT status FROM meeting_suggestion_state WHERE owner_id=$1 AND id=$2",
        [c.dona.titular, c.documento],
      ),
    ).toEqual([{ status: "pronto" }]);
  } finally {
    await c.banco.fechar();
  }
});

it("assistente.regra_aplicar: B não aplica a regra à reunião de A", async () => {
  const c = await montarAssistente();
  try {
    await c.pedir("tarefas_reuniao");
    await c.executar();
    expect(c.simulador.chamadas).toHaveLength(1);
    await provarAssistente(c, "regra_aplicar", c.documento);
    expect(c.simulador.chamadas).toHaveLength(1);
    expect(
      await c.banco.comoAdmin("SELECT title FROM tasks WHERE owner_id=$1 AND deleted_at IS NULL", [
        c.dona.titular,
      ]),
    ).toEqual([{ title: `Envio ${TEXTO} amanhã` }]);
  } finally {
    await c.banco.fechar();
  }
});

it("assistente.exclusao_conversa: B não registra a retirada da conversa de A", async () => {
  const c = await montarAssistente();
  try {
    const conversa = c.banco.novoId();
    const quando = c.banco.relogio.agora();
    await c.banco.comoAdmin(
      "INSERT INTO assistant_conversation_withdrawals (owner_id,conversation_id,withdrawn_at) VALUES ($1,$2,$3)",
      [c.dona.titular, conversa, quando],
    );
    await provarAssistente(c, "exclusao_conversa", conversa);
    expect(c.registro.anotadas).toEqual([
      {
        exclusao: { kind: "conversation", owner_id: c.dona.titular, conversation_id: conversa },
        quando,
      },
    ]);
    expect(
      await c.banco.comoAdmin(
        "SELECT recorded_at IS NOT NULL AS anotada FROM assistant_conversation_withdrawals WHERE owner_id=$1 AND conversation_id=$2",
        [c.dona.titular, conversa],
      ),
    ).toEqual([{ anotada: true }]);
    expect(c.simulador.chamadas).toHaveLength(0);
  } finally {
    await c.banco.fechar();
  }
});
