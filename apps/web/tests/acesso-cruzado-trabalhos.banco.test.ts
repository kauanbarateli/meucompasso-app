/** Trabalhos reais entre contas; as origens e textos são sintéticos. */
import type { Id } from "@app/base/identificadores";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import { criarReunioesNoServidor, type RegistroDeRetiradas } from "@app/reunioes/servidor";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import exemplo from "../../../contracts/timbro/v1/transcricao.exemplo.json" with { type: "json" };
import {
  abrirOperacoes,
  confirmada,
  detalhe,
} from "../../../packages/servidor/tests/operacoes-apoio.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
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
      modulo === "conexoes" ? alvo : null,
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
  const alheio = await enfileirar(banco, outra, modulo, tipo, alvo);
  const ausente = await enfileirar(banco, outra, modulo, tipo, banco.novoId());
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
) {
  const job = await enfileirar(banco, dona, modulo, tipo, alvo);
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
