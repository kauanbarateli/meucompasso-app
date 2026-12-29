/** Pedidos válidos de trabalho entre duas contas; só dados e provedores sintéticos. */
import { criarClickupNoServidor } from "@app/clickup/servidor";
import { criarIaSimulada } from "@app/conectores/simulador-ia";
import { criarReunioesNoServidor } from "@app/reunioes/servidor";
import { criarApi } from "@app/servidor/api";
import { criarExecutor } from "@app/servidor/trabalhos";
import {
  type Ambiente,
  abrirAmbiente,
  ORIGEM,
  type Pessoa,
  type Resposta,
} from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import exemplo from "../../../contracts/timbro/v1/transcricao.exemplo.json" with { type: "json" };
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { criarResumoComIa } from "../servidor/resumo-ia.ts";
import {
  frasesEm,
  identificadoresEm,
  linhasDe,
  tabelasComTitular,
} from "./acesso-cruzado-apoio.ts";

const SEGREDO = "Zircônio sintético somente de A";
let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
let tabelas: string[];
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  tabelas = await tabelasComTitular(ambiente);
});
beforeEach(async () => {
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));
const enviar = (pessoa: Pessoa, nome: string, dados: Record<string, unknown>) =>
  pessoa.comando(nome, dados);
type Envio = typeof enviar;

/** B pede o alvo e um inexistente antes de A; ambas as respostas têm o mesmo resultado. */
async function provarComando(
  nome: string,
  alvo: string,
  dados: (id: string) => Record<string, unknown>,
  envio: Envio = enviar,
) {
  const antes = await linhasDe(ambiente, tabelas, a.titular);
  const pedido = dados(alvo);
  const enviado = JSON.stringify(pedido);
  const alheio = await envio(b, nome, pedido);
  const ausente = await envio(b, nome, dados(ambiente.novoId()));
  expect(alheio.status).toBe(ausente.status);
  expect(alheio.corpo.receipt?.result).toBe(ausente.corpo.receipt?.result);
  expect(alheio.corpo.receipt?.code ?? alheio.corpo.error?.code).toBe(
    ausente.corpo.receipt?.code ?? ausente.corpo.error?.code,
  );
  expect(alheio.corpo.receipt?.result).not.toBe("applied");
  const resposta = JSON.stringify(alheio.corpo);
  expect(resposta).not.toContain(SEGREDO);
  for (const id of new Set(identificadoresEm(JSON.stringify(antes))))
    if (!enviado.includes(id)) expect(resposta).not.toContain(id);
  for (const frase of frasesEm(antes))
    if (!enviado.includes(frase)) expect(resposta).not.toContain(frase);
  expect(await linhasDe(ambiente, tabelas, a.titular)).toEqual(antes);
  const proprio = await envio(a, nome, dados(alvo));
  expect(proprio.corpo.receipt, nome).toMatchObject({ result: "applied" });
}

async function criarTarefa() {
  const id = ambiente.novoId();
  const r = await a.comando("criarTarefa", {
    entity_id: id,
    changes: novos({ title: SEGREDO, description: "", due_on: null }),
  });
  expect(r.corpo.receipt.result).toBe("applied");
  return id;
}

it("restaurarTarefaEditada: B não restaura a tarefa excluída de A", async () => {
  const id = await criarTarefa();
  expect(
    (await a.comando("excluirTarefa", { entity_id: id, observed_version: 1 })).corpo.receipt.result,
  ).toBe("applied");
  await provarComando("restaurarTarefaEditada", id, (entity_id) => ({
    entity_id,
    observed_version: 2,
    changes: {
      deleted: { seen: true, next: false },
      title: { seen: SEGREDO, next: SEGREDO },
      due_on: { seen: null, next: null },
      due_time: { seen: null, next: null },
    },
  }));
});

it("registrarAbertura: B não registra a tarefa de A", async () => {
  const id = await criarTarefa();
  const abertura = ambiente.novoId();
  await provarComando("registrarAbertura", id, (record_id) => ({
    entity_id: abertura,
    changes: novos({ record_type: "tarefa", record_id }),
  }));
});

it("criarEscolhaDeModulo: escolhas independentes não atravessam contas", async () => {
  const id = ambiente.novoId();
  const pedido = (hidden: boolean) => ({
    entity_id: id,
    changes: novos({ module: "habitos", hidden, disabled: false }),
  });
  const antes = await linhasDe(ambiente, tabelas, a.titular);
  expect((await b.comando("criarEscolhaDeModulo", pedido(true))).corpo.receipt.result).toBe(
    "applied",
  );
  expect(await linhasDe(ambiente, tabelas, a.titular)).toEqual(antes);
  expect(
    await ambiente.comoAdmin("SELECT id FROM module_settings WHERE owner_id=$1 AND id=$2", [
      a.titular,
      id,
    ]),
  ).toEqual([]);
  expect((await a.comando("criarEscolhaDeModulo", pedido(false))).corpo.receipt.result).toBe(
    "applied",
  );
  const linhas = await ambiente.comoAdmin<{ owner_id: string; hidden: boolean }>(
    "SELECT owner_id, hidden FROM module_settings WHERE id=$1 AND owner_id IN ($2,$3)",
    [id, a.titular, b.titular],
  );
  expect(linhas).toHaveLength(2);
  expect(linhas).toContainEqual({ owner_id: a.titular, hidden: false });
  expect(linhas).toContainEqual({ owner_id: b.titular, hidden: true });
});

async function calendario() {
  const conexao = ambiente.novoId();
  const id = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel) VALUES ($1,$2,'google','sintetica','Conta sintética',now(),now(),'web')",
    [a.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connection_permissions (owner_id,connection_id,permission) VALUES ($1,$2,'consultar_eventos')",
    [a.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,changed_at,changed_channel) VALUES ($1,$2,$3,'sintetico','Agenda sintética',now(),'web')",
    [a.titular, id, conexao],
  );
  return id;
}

async function transcricao() {
  const id = ambiente.novoId();
  const conteudo = structuredClone(exemplo);
  const fala = conteudo.utterances[0];
  if (!fala) throw new Error("Fala sintética ausente.");
  fala.text = "Envio a proposta amanhã às 16:30";
  const texto = JSON.stringify(conteudo);
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id,id,name,modified_at,channel) VALUES ($1,$2,$3,now(),'timbro')",
    [a.titular, id, SEGREDO],
  );
  await ambiente.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id,id,content,stored_size) VALUES ($1,$2,$3::jsonb,$4)",
    [a.titular, id, texto, Buffer.byteLength(texto)],
  );
  return id;
}

it("criarRegraDeTranscricao: B não referencia o calendário de A", async () => {
  const id = await calendario();
  const regra = ambiente.novoId();
  await provarComando("criarRegraDeTranscricao", id, (calendar_id) => ({
    entity_id: regra,
    changes: novos({ calendar_id, enabled: false }),
  }));
});

async function reuniaoComIa() {
  const documento = await transcricao();
  const simulador = criarIaSimulada();
  const ia = criarResumoComIa({
    banco: ambiente.banco,
    conta: CONTA,
    aceitesExigidos: {},
    relogio: ambiente.relogio,
    ids: ambiente.fontes.ids,
    configuracao: {
      fornecedor: "Simulador",
      retencao: "Nenhuma",
      politica: "teste-1",
      tetoEmCentavos: 10,
      provedor: simulador,
    },
  });
  const modulos = [
    ...MODULOS.filter(({ id }) => id !== "reunioes" && id !== "assistente"),
    criarReunioesNoServidor(ia.prever),
    ia.modulo,
  ];
  const fontes = { ...ambiente.fontes, modulos };
  const api = criarApi(fontes);
  const executar = () => criarExecutor(fontes).executar();
  const envio: Envio = async (pessoa, nome, dados) => {
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(pessoa.envelope(nome, dados)),
      }),
    );
    return {
      status: resposta.status,
      corpo: await resposta.json(),
      cabecalhos: resposta.headers,
    } satisfies Resposta;
  };
  const consulta = async (nome: string) => {
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/${nome}?id=${documento}&estimate=1`, {
        headers: a.cabecalhos,
      }),
    );
    expect(resposta.status).toBe(200);
    return (await resposta.json()).data;
  };
  expect(
    (
      await envio(a, "autorizarFonteDaIa", {
        changes: novos({ source: { module: "arquivos" }, policy: "teste-1" }),
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  return { documento, envio, consulta, executar };
}

it("gerarResumoDaReuniao: B não gera resumo de transcrição de A", async () => {
  const c = await reuniaoComIa();
  const estado = await c.consulta("resumoDaReuniao");
  await provarComando(
    "gerarResumoDaReuniao",
    c.documento,
    (entity_id) => ({
      entity_id,
      changes: novos({
        revision: exemplo.revision,
        summary_version: estado.version,
        estimated_cents: estado.estimated_cents,
      }),
    }),
    c.envio,
  );
});

it("procurarTarefasNaReuniao: B não procura na transcrição de A", async () => {
  const c = await reuniaoComIa();
  const estado = await c.consulta("sugestoesDaReuniao");
  await provarComando(
    "procurarTarefasNaReuniao",
    c.documento,
    (entity_id) => ({
      entity_id,
      changes: novos({
        revision: estado.revision,
        search_version: estado.version,
        estimated_cents: estado.estimated_cents,
      }),
    }),
    c.envio,
  );
});

it("apagarResumoDaReuniao: B não apaga resumo pronto de A", async () => {
  const c = await reuniaoComIa();
  const estado = await c.consulta("resumoDaReuniao");
  expect(
    (
      await c.envio(a, "gerarResumoDaReuniao", {
        entity_id: c.documento,
        changes: novos({
          revision: exemplo.revision,
          summary_version: estado.version,
          estimated_cents: estado.estimated_cents,
        }),
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  await c.executar();
  const pronto = await c.consulta("resumoDaReuniao");
  expect(pronto.status).toBe("pronto");
  await provarComando(
    "apagarResumoDaReuniao",
    c.documento,
    (entity_id) => ({
      entity_id,
      observed_version: pronto.version,
      changes: { status: { seen: "pronto", next: "vazio" } },
    }),
    c.envio,
  );
});

it("recusarSugestao: B não recusa sugestão da reunião de A", async () => {
  const c = await reuniaoComIa();
  const estado = await c.consulta("sugestoesDaReuniao");
  expect(
    (
      await c.envio(a, "procurarTarefasNaReuniao", {
        entity_id: c.documento,
        changes: novos({
          revision: estado.revision,
          search_version: estado.version,
          estimated_cents: estado.estimated_cents,
        }),
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  await c.executar();
  const sugestoes = await c.consulta("sugestoesDaReuniao");
  const item = sugestoes.items[0];
  expect(item).toBeDefined();
  await provarComando(
    "recusarSugestao",
    item.tarefa,
    (entity_id) => ({
      entity_id,
      observed_version: item.version,
      changes: { status: { seen: "aberta", next: "recusada" } },
    }),
    c.envio,
  );
});

it("alterarVinculoDaTranscricao: B não altera vínculo de A", async () => {
  const documento = await transcricao();
  const id = await calendario();
  const inicio = "2027-03-16T13:00:00.000Z";
  const fim = "2027-03-16T14:00:00.000Z";
  const eventos = ["primeiro", "segundo"].map((ocorrencia) => ({
    calendario: id,
    ocorrencia,
    versao: "versao-1",
    titulo: "Reunião sintética",
    inicio,
    fim,
  }));
  const fonte = {
    calendarios: async () => [{ id, nome: "Agenda sintética" }],
    ocorrencias: async () => eventos,
    ocorrencia: async () => ({ existe: true, versao: "versao-1" }),
  };
  const api = criarApi({
    ...ambiente.fontes,
    modulos: MODULOS.map((modulo) =>
      modulo.id === "reunioes" ? criarReunioesNoServidor(undefined, undefined, fonte) : modulo,
    ),
  });
  const envio: Envio = async (pessoa, nome, dados) => {
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(pessoa.envelope(nome, dados)),
      }),
    );
    return {
      status: resposta.status,
      corpo: await resposta.json(),
      cabecalhos: resposta.headers,
    } satisfies Resposta;
  };
  const campos = {
    calendar_id: id,
    occurrence_key: "primeiro",
    occurrence_version: "versao-1",
    starts_at: inicio,
    ends_at: fim,
  };
  expect(
    (
      await envio(a, "vincularTranscricaoAoEvento", {
        entity_id: documento,
        changes: novos(campos),
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  await provarComando(
    "alterarVinculoDaTranscricao",
    documento,
    (entity_id) => ({
      entity_id,
      observed_version: 1,
      changes: {
        calendar_id: { seen: id, next: id },
        occurrence_key: { seen: "primeiro", next: "segundo" },
        occurrence_version: { seen: "versao-1", next: "versao-1" },
        starts_at: { seen: inicio, next: inicio },
        ends_at: { seen: fim, next: fim },
      },
    }),
    envio,
  );
  expect(
    await ambiente.comoAdmin(
      "SELECT occurrence_key, version FROM meeting_event_links WHERE owner_id=$1 AND document_id=$2",
      [a.titular, documento],
    ),
  ).toEqual([{ occurrence_key: "segundo", version: 2 }]);
});

it("catalogoClickUp: B recebe catálogo vazio para conexão de A", async () => {
  const conexao = ambiente.novoId();
  const item = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel) VALUES ($1,$2,'clickup','sintetica','Conta sintética',now(),now(),'web')",
    [a.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO clickup_catalog (owner_id,id,connection_id,workspace_id,kind,external_id,space_id,name,changed_at,changed_channel) VALUES ($1,$2,$3,'sintetico','space','espaco','espaco',$4,now(),'web')",
    [a.titular, item, conexao, SEGREDO],
  );
  const clickup = criarClickupNoServidor(async ({ titular }) =>
    titular === a.titular ? [conexao] : [],
  );
  const api = criarApi({
    ...ambiente.fontes,
    modulos: MODULOS.map((modulo) => (modulo.id === "clickup" ? clickup : modulo)),
  });
  const consultar = async (pessoa: Pessoa, id: string) => {
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/catalogoClickUp?conexao=${id}`, {
        headers: pessoa.cabecalhos,
      }),
    );
    return { status: resposta.status, corpo: await resposta.json() };
  };
  const antes = await linhasDe(ambiente, tabelas, a.titular);
  const alheio = await consultar(b, conexao);
  const ausente = await consultar(b, ambiente.novoId());
  expect(alheio.status).toBe(ausente.status);
  expect(alheio.corpo.error?.code).toBe(ausente.corpo.error?.code);
  expect(alheio.corpo.data).toEqual(ausente.corpo.data);
  expect(JSON.stringify(alheio.corpo)).not.toContain(SEGREDO);
  expect(await linhasDe(ambiente, tabelas, a.titular)).toEqual(antes);
  const proprio = await consultar(a, conexao);
  expect(proprio.status).toBe(200);
  expect(proprio.corpo.data.itens).toContainEqual(
    expect.objectContaining({ id: item, name: SEGREDO }),
  );
});

it("historicoDeDelegacoesDoProjeto: B não lê o histórico de A", async () => {
  const projeto = ambiente.novoId();
  const delegacao = ambiente.novoId();
  expect(
    (await a.comando("criarProjeto", { entity_id: projeto, changes: novos({ name: SEGREDO }) }))
      .corpo.receipt.result,
  ).toBe("applied");
  await ambiente.comoAdmin(
    "INSERT INTO project_delegations (owner_id,id,task_id,connection_id,project_id,recipients,removed_self,created_at,confirmed_at,version) VALUES ($1,$2,$3,$4,$5,'[]'::jsonb,false,now(),now(),1)",
    [a.titular, delegacao, ambiente.novoId(), ambiente.novoId(), projeto],
  );
  const consultar = async (pessoa: Pessoa, id: string) => {
    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/historicoDeDelegacoesDoProjeto`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ id }),
      }),
    );
    return { status: resposta.status, corpo: await resposta.json() };
  };
  const antes = await linhasDe(ambiente, tabelas, a.titular);
  const alheio = await consultar(b, projeto);
  const ausente = await consultar(b, ambiente.novoId());
  expect(alheio.status).toBe(ausente.status);
  expect(alheio.corpo.error?.code).toBe(ausente.corpo.error?.code);
  expect(JSON.stringify(alheio.corpo)).not.toContain(delegacao);
  expect(JSON.stringify(alheio.corpo)).not.toContain(SEGREDO);
  expect(await linhasDe(ambiente, tabelas, a.titular)).toEqual(antes);
  const proprio = await consultar(a, projeto);
  expect(proprio.status).toBe(200);
  expect(proprio.corpo.data.itens).toContainEqual(expect.objectContaining({ id: delegacao }));
});
