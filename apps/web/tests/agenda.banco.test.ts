import { fuso } from "@app/base/tempo";
import { criarApi } from "@app/servidor/api";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { camposParaCriarEvento, definicaoAgendaSintetica as definicao } from "./fixtures/agenda.ts";

let ambiente: Ambiente;
let a: Pessoa;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
beforeEach(async () => {
  a = await ambiente.pessoa({ fuso: "America/New_York" });
});
afterAll(() => ambiente?.fechar());

const semana = (date = "2027-03-16") => a.consulta("semanaDaAgenda", { date });
const criar = (
  definition: Parameters<typeof camposParaCriarEvento>[0] = definicao,
  id = ambiente.novoId(),
) =>
  a.comando("criarEvento", {
    entity_id: id,
    changes: camposParaCriarEvento(definition),
  });

const quandoVisto = { schedule: definicao.schedule, recurrence: definicao.recurrence };
const guardaDoHorario = { seen: quandoVisto, next: quandoVisto };
const excluir = (id: string, versao: number) =>
  a.comando("excluirEvento", {
    entity_id: id,
    observed_version: versao,
    changes: { delete_version: { seen: versao, next: null } },
  });

const excecao = {
  original_date: "2027-03-14",
  replacement: {
    title: "Compromisso movido",
    category: "personal",
    schedule: { ...definicao.schedule, date: "2027-03-15", time: "12:00" },
  },
};
const comExcecao = { ...definicao, exceptions: [excecao] };

async function criarComExcecao(base = definicao) {
  const id = ambiente.novoId();
  expect((await criar(base, id)).corpo.receipt.result).toBe("applied");
  const pedido = a.envelope("editarOcorrencia", {
    entity_id: id,
    observed_version: 1,
    changes: {
      quando: guardaDoHorario,
      exception_2027_03_14: { seen: null, next: { replacement: excecao.replacement } },
    },
  });
  const edicao = await a.enviar(pedido);
  expect(edicao.corpo.receipt).toMatchObject({ result: "applied", version: 2 });
  expect((await a.enviar(pedido)).corpo.receipt).toEqual(edicao.corpo.receipt);
  return id;
}

it("calcula a semana de uma regra com uma exceção, mantendo os outros dias e o recibo", async () => {
  const id = await criarComExcecao();
  const resposta = await semana();
  expect(resposta.corpo.data).toMatchObject({
    starts_on: "2027-03-15",
    ends_before: "2027-03-22",
    limited: false,
    occurrences: [
      { event_id: id, original_date: "2027-03-14", starts_at: "2027-03-15T16:00:00.000Z" },
      { event_id: id, original_date: "2027-03-17", starts_at: "2027-03-17T13:00:00.000Z" },
      { event_id: id, original_date: "2027-03-21", starts_at: "2027-03-21T13:00:00.000Z" },
    ],
  });
});

it.each([
  ["edição", { ...definicao, title: "Série editada" }, "2027-03-17T13:00:00.000Z"],
  [
    "movimento",
    { ...definicao, schedule: { ...definicao.schedule, time: "11:00" } },
    "2027-03-17T15:00:00.000Z",
  ],
])("descarta as exceções após a confirmação de %s de Todos", async (_, nova, quarta) => {
  const id = await criarComExcecao();
  const mudanca = await a.comando("editarEvento", {
    entity_id: id,
    observed_version: 2,
    changes: {
      title: { seen: definicao.title, next: nova.title },
      quando: { seen: quandoVisto, next: { schedule: nova.schedule, recurrence: nova.recurrence } },
      exceptions_version: { seen: 2, next: null },
    },
  });
  expect(mudanca.corpo.receipt).toMatchObject({ result: "applied", version: 3 });
  expect((await semana()).corpo.data.occurrences).toMatchObject([
    { original_date: "2027-03-17", starts_at: quarta },
    { original_date: "2027-03-21" },
  ]);
  expect((await a.consulta("detalheDoEvento", { id })).corpo.data.definition.exceptions).toEqual(
    [],
  );
});

it("exclui a série inteira com a exceção e restaura ambas pelo recibo", async () => {
  const id = await criarComExcecao();
  const retirada = await excluir(id, 2);
  expect(retirada.corpo.receipt).toMatchObject({ result: "applied", version: 3 });
  expect((await semana()).corpo.data.occurrences).toEqual([]);
  expect((await a.consulta("detalheDoEvento", { id })).status).toBe(404);
  const restauracao = await a.comando("restaurarEvento", {
    entity_id: id,
    observed_version: 3,
    changes: { deleted_version: { seen: 3, next: null } },
  });
  expect(restauracao.corpo.receipt).toMatchObject({ result: "applied", version: 4 });
  expect((await semana()).corpo.data.occurrences).toMatchObject([
    { original_date: "2027-03-14", starts_at: "2027-03-15T16:00:00.000Z" },
    { original_date: "2027-03-17" },
    { original_date: "2027-03-21" },
  ]);
});

it("recusa uma exceção fora da série e aceita outro pedido com a mesma versão", async () => {
  const id = ambiente.novoId();
  await criar(definicao, id);
  const editar = (campo: string) =>
    a.comando("editarOcorrencia", {
      entity_id: id,
      observed_version: 1,
      changes: {
        quando: guardaDoHorario,
        [campo]: { seen: null, next: { replacement: excecao.replacement } },
      },
    });
  const invalida = await editar("exception_2027_03_15");
  expect(invalida.corpo.receipt).toMatchObject({ result: "rejected", code: "invalido" });
  expect((await editar("exception_2027_03_14")).corpo.receipt).toMatchObject({
    result: "applied",
    version: 2,
  });
});

it("pede nova confirmação quando uma exceção muda depois de aberta a edição de Todos", async () => {
  const id = await criarComExcecao();
  const atrasada = await a.comando("editarEvento", {
    entity_id: id,
    observed_version: 1,
    changes: {
      quando: {
        seen: quandoVisto,
        next: { ...quandoVisto, schedule: { ...quandoVisto.schedule, time: "12:00" } },
      },
      exceptions_version: { seen: 0, next: null },
    },
  });
  expect(atrasada.corpo.receipt).toMatchObject({
    result: "conflict",
    version: 2,
    conflicts: [{ field: "exceptions_version", current: 2 }],
  });
  expect((await a.consulta("detalheDoEvento", { id })).corpo.data.definition).toEqual(comExcecao);

  const alterado = { ...quandoVisto, schedule: { ...quandoVisto.schedule, time: "12:00" } };
  const confirmada = await a.comando("editarEvento", {
    entity_id: id,
    observed_version: 2,
    changes: {
      quando: { seen: quandoVisto, next: alterado },
      exceptions_version: { seen: 2, next: null },
    },
  });
  expect(confirmada.corpo.receipt).toMatchObject({ result: "applied", version: 3 });
  const excecaoAtrasada = await a.comando("editarOcorrencia", {
    entity_id: id,
    observed_version: 2,
    changes: {
      quando: guardaDoHorario,
      exception_2027_03_17: { seen: null, next: { replacement: null } },
    },
  });
  expect(excecaoAtrasada.corpo.receipt).toMatchObject({
    result: "conflict",
    version: 3,
    conflicts: [{ field: "quando", current: alterado }],
  });
  expect((await a.consulta("detalheDoEvento", { id })).corpo.data.definition.exceptions).toEqual(
    [],
  );
});

it("recusa a semana com dia inválido e devolve a semana do relógio injetado sem parâmetro", async () => {
  expect((await semana("2027-02-29")).status).toBe(400);
  expect((await a.consulta("semanaDaAgenda")).corpo.data).toMatchObject({
    starts_on: "2026-03-16",
    ends_before: "2026-03-23",
    today: "2026-03-16",
    occurrences: [],
  });
});

it("exporta só os eventos do titular e remove suas séries ativas e excluídas na exclusão", async () => {
  const id = await criarComExcecao();
  const b = await ambiente.pessoa();
  const deB = await b.comando("criarEvento", { changes: camposParaCriarEvento(definicao) });
  expect(deB.corpo.receipt.result).toBe("applied");
  await excluir(id, 2);
  const ativo = ambiente.novoId();
  expect((await criar(definicao, ativo)).corpo.receipt.result).toBe("applied");

  const modulo = MODULOS.find((modulo) => modulo.id === "agenda");
  if (!modulo) throw new Error("Agenda ausente da montagem.");
  const exportar = "exportar" in modulo.dadosDaConta ? modulo.dadosDaConta.exportar : undefined;
  if (typeof exportar === "undefined") throw new Error("Exportação da Agenda ausente da montagem.");
  const exportado = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    exportar({
      titular: a.titular,
      agora: ambiente.relogio.agora(),
      fuso: fuso("America/New_York"),
      banco,
    }),
  );
  expect(exportado).toHaveProperty("eventos.length", 2);
  expect(exportado).toHaveProperty(
    "eventos",
    expect.arrayContaining([
      expect.objectContaining({ id, definition: comExcecao, deleted_at: expect.any(Date) }),
      expect.objectContaining({ id: ativo, deleted_at: null }),
    ]),
  );
  await ambiente.banco.comoPessoa(a.titular, (banco) =>
    modulo.dadosDaConta.excluirDoTitular({
      titular: a.titular,
      agora: ambiente.relogio.agora(),
      fuso: fuso("America/New_York"),
      banco,
    }),
  );
  const sobraram = await ambiente.comoAdmin<{ owner_id: string }>(
    "SELECT owner_id FROM agenda_events WHERE owner_id = ANY($1)",
    [[a.titular, b.titular]],
  );
  expect(sobraram).toEqual([{ owner_id: b.titular }]);
});

it("registra a duração da consulta e a contagem da semana sem incluir o conteúdo", async () => {
  await criarComExcecao();
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    await semana();
    const registro = log.mock.calls
      .map(([linha]) => JSON.parse(String(linha)))
      .find(({ nome }) => nome === "semanaDaAgenda");
    expect(registro).toEqual({
      evento: "projecao",
      nome: "semanaDaAgenda",
      codigo: "ok",
      duracao_ms: expect.any(Number),
      contagem: 3,
    });
  } finally {
    log.mockRestore();
  }
});

it("a restauração de uma série excluída pertence à conta que a criou", async () => {
  const id = await criarComExcecao();
  await excluir(id, 2);
  const b = await ambiente.pessoa();
  const pedido = await b.comando("restaurarEvento", {
    entity_id: id,
    observed_version: 3,
    changes: { deleted_version: { seen: 3, next: null } },
  });
  expect(pedido.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  expect((await a.consulta("detalheDoEvento", { id })).status).toBe(404);
});

it("cancela só uma ocorrência e permite desfazer o cancelamento", async () => {
  const id = ambiente.novoId();
  await criar(definicao, id);
  const cancelada = { replacement: null };
  const mudar = (versao: number, seen: unknown, next: unknown) =>
    a.comando("editarOcorrencia", {
      entity_id: id,
      observed_version: versao,
      changes: { quando: guardaDoHorario, exception_2027_03_17: { seen, next } },
    });
  expect((await mudar(1, null, cancelada)).corpo.receipt.result).toBe("applied");
  expect((await semana()).corpo.data.occurrences).toMatchObject([{ original_date: "2027-03-21" }]);
  expect((await mudar(2, cancelada, null)).corpo.receipt.result).toBe("applied");
  expect((await semana()).corpo.data.occurrences).toMatchObject([
    { original_date: "2027-03-17" },
    { original_date: "2027-03-21" },
  ]);
});

it("permite ler com agenda.ler e exige agenda.escrever para mudar um evento", async () => {
  const soLeitura = criarApi({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => ({
        titular: a.titular,
        canal: "agente",
        doAplicativo: false,
        cliente: "cliente-sintetico",
        capacidades: new Set(["agenda.ler"]),
      }),
    },
  });
  expect(
    (await soLeitura.tratar(new Request(`${ORIGEM}/api/v1/consultas/semanaDaAgenda`))).status,
  ).toBe(200);
  const resposta = await soLeitura.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(
        a.envelope("criarEvento", {
          changes: camposParaCriarEvento(definicao),
        }),
      ),
    }),
  );
  expect(resposta.status).toBe(403);
  expect((await semana()).corpo.data.occurrences).toEqual([]);
});

it("um desfazer atrasado não restaura uma exclusão mais recente", async () => {
  const id = await criarComExcecao();
  await excluir(id, 2);
  const desfazer = (versao: number) =>
    a.comando("restaurarEvento", {
      entity_id: id,
      observed_version: versao,
      changes: { deleted_version: { seen: versao, next: null } },
    });
  expect((await desfazer(3)).corpo.receipt.result).toBe("applied");
  expect((await excluir(id, 4)).corpo.receipt).toMatchObject({ result: "applied", version: 5 });
  expect((await desfazer(3)).corpo.receipt).toMatchObject({
    result: "conflict",
    version: 5,
    conflicts: [{ field: "deleted_version", current: 5 }],
  });
  expect((await a.consulta("detalheDoEvento", { id })).status).toBe(404);
});

it("recusa editar duas exceções distintas no comando Só este", async () => {
  const id = ambiente.novoId();
  await criar(definicao, id);
  const tentativa = await a.comando("editarOcorrencia", {
    entity_id: id,
    observed_version: 1,
    changes: {
      quando: guardaDoHorario,
      exception_2027_03_14: { seen: null, next: { replacement: excecao.replacement } },
      exception_2027_03_17: { seen: null, next: { replacement: null } },
    },
  });
  expect(tentativa.corpo.receipt).toMatchObject({
    result: "rejected",
    code: "invalido",
  });
  expect((await a.consulta("detalheDoEvento", { id })).corpo.data.definition).toEqual(definicao);
});

it("combina título, local, descrição e horário enviados a partir da mesma versão", async () => {
  const id = ambiente.novoId();
  await criar(definicao, id);
  const quando = { schedule: definicao.schedule, recurrence: definicao.recurrence };
  const pedidos = [
    { title: { seen: definicao.title, next: "Novo título" } },
    { location: { seen: "", next: "Sala Azul" } },
    { description: { seen: "", next: "Levar os apontamentos" } },
    {
      quando: {
        seen: quando,
        next: { ...quando, schedule: { ...quando.schedule, time: "11:00" } },
      },
      exceptions_version: { seen: 0, next: null },
    },
  ].map((changes) => a.envelope("editarEvento", { entity_id: id, observed_version: 1, changes }));
  const respostas = await Promise.all(pedidos.map((pedido) => a.enviar(pedido)));
  expect(respostas.map((resposta) => resposta.corpo.receipt.result)).toEqual(
    Array(4).fill("applied"),
  );
  expect((await a.consulta("detalheDoEvento", { id })).corpo.data.definition).toMatchObject({
    title: "Novo título",
    location: "Sala Azul",
    description: "Levar os apontamentos",
    schedule: { time: "11:00" },
  });
});

it("combina exceções em dias distintos e mantém o conflito na mesma data", async () => {
  const id = ambiente.novoId();
  await criar(definicao, id);
  const quando = { schedule: definicao.schedule, recurrence: definicao.recurrence };
  const editar = (campo: string, mudanca: unknown) =>
    a.comando("editarOcorrencia", {
      entity_id: id,
      observed_version: 1,
      changes: {
        quando: { seen: quando, next: quando },
        [campo]: { seen: null, next: mudanca },
      },
    });
  const cancelamento = { replacement: null };
  const movimento = { replacement: excecao.replacement };
  const ambas = await Promise.all([
    editar("exception_2027_03_14", movimento),
    editar("exception_2027_03_17", cancelamento),
  ]);
  expect(ambas.map((resposta) => resposta.corpo.receipt.result)).toEqual(["applied", "applied"]);
  const conflito = await editar("exception_2027_03_14", cancelamento);
  expect(conflito.corpo.receipt).toMatchObject({
    result: "conflict",
    conflicts: [{ field: "exception_2027_03_14", current: movimento }],
  });
  expect((await a.consulta("detalheDoEvento", { id })).corpo.data.definition.exceptions).toEqual([
    excecao,
    { original_date: "2027-03-17", ...cancelamento },
  ]);
});

it("recusa o término que deixa a série sem ocorrência e ordena os dias lidos e regravados", async () => {
  const id = ambiente.novoId();
  const invalida = {
    ...definicao,
    recurrence: {
      frequency: "weekly",
      weekdays: [3],
      until: "2027-03-08",
    },
  };
  const recusa = await criar(invalida, id);
  expect(recusa.corpo.receipt).toMatchObject({
    result: "rejected",
    code: "invalido",
    message: "A repetição precisa ter uma ocorrência até a data de término.",
  });
  const foraDeOrdem = { ...definicao, recurrence: { ...definicao.recurrence, weekdays: [3, 0] } };
  expect((await criar(foraDeOrdem, id)).corpo.receipt.result).toBe("applied");
  const { definition } = (await a.consulta("detalheDoEvento", { id })).corpo.data;
  expect(definition.recurrence.weekdays).toEqual([0, 3]);
  const quando = { schedule: definition.schedule, recurrence: definition.recurrence };
  const edicao = await a.comando("editarEvento", {
    entity_id: id,
    observed_version: 1,
    changes: {
      quando: {
        seen: quando,
        next: { ...quando, recurrence: { ...quando.recurrence, weekdays: [5, 3, 0] } },
      },
      exceptions_version: { seen: 0, next: null },
    },
  });
  expect(edicao.corpo.receipt.result).toBe("applied");
  expect(
    (await a.consulta("detalheDoEvento", { id })).corpo.data.definition.recurrence.weekdays,
  ).toEqual([0, 3, 5]);
});

it("orienta sobre a 101ª exceção e mantém as 100 existentes", async () => {
  const id = ambiente.novoId();
  const diaria = { ...definicao, recurrence: { frequency: "daily", until: null } };
  await criar(diaria, id);
  // Prepara uma série já em uso sem fazer cem pedidos que fogem deste cenário.
  const exceptions = Array.from({ length: 100 }, (_, i) => ({
    original_date: new Date(Date.UTC(2027, 2, 7 + i)).toISOString().slice(0, 10),
    replacement: null,
  }));
  await ambiente.comoAdmin(
    "UPDATE agenda_events SET definition = $1 WHERE owner_id = $2 AND id = $3",
    [JSON.stringify({ ...diaria, exceptions }), a.titular, id],
  );
  const quando = { schedule: diaria.schedule, recurrence: diaria.recurrence };
  const tentativa = await a.comando("editarOcorrencia", {
    entity_id: id,
    observed_version: 1,
    changes: {
      quando: { seen: quando, next: quando },
      exception_2027_08_01: { seen: null, next: { replacement: null } },
    },
  });
  expect(tentativa.corpo.receipt).toMatchObject({
    result: "rejected",
    code: "invalido",
    message: "A série já tem 100 exceções. Desfaça uma exceção existente para alterar outro dia.",
  });
  expect((await a.consulta("detalheDoEvento", { id })).corpo.data.definition.exceptions).toEqual(
    exceptions,
  );
});

it("grava a data e o canal da exclusão e mantém a mesma versão que o recibo", async () => {
  const id = ambiente.novoId();
  await criar(definicao, id);
  const deslocamento = 60_000;
  ambiente.relogio.avancar(deslocamento);
  try {
    const agente = criarApi({
      ...ambiente.fontes,
      sessoes: {
        sessaoDe: async () => ({
          titular: a.titular,
          canal: "agente",
          doAplicativo: false,
          cliente: "outro-aparelho",
          capacidades: new Set(["agenda.escrever"]),
        }),
      },
    });
    const pedido = a.envelope("excluirEvento", {
      entity_id: id,
      observed_version: 1,
      changes: { delete_version: { seen: 1, next: null } },
    });
    const resposta = await agente.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(pedido),
      }),
    );
    expect(await resposta.json()).toMatchObject({ receipt: { result: "applied", version: 2 } });
    const agora = new Date(ambiente.relogio.agora());
    const linhas = await ambiente.comoAdmin(
      "SELECT changed_at, changed_channel, deleted_at, version FROM agenda_events WHERE owner_id = $1 AND id = $2",
      [a.titular, id],
    );
    expect(linhas).toEqual([
      { changed_at: agora, changed_channel: "agente", deleted_at: agora, version: 2 },
    ]);
  } finally {
    ambiente.relogio.avancar(-deslocamento);
  }
});

it("lê a definição gravada antes da separação e preserva a regra e a exceção", async () => {
  const id = await criarComExcecao();
  await ambiente.comoAdmin(
    "UPDATE agenda_events SET definition = definition - ARRAY['location', 'description', 'exceptions_version'] WHERE owner_id = $1 AND id = $2",
    [a.titular, id],
  );
  expect((await a.consulta("detalheDoEvento", { id })).corpo.data).toMatchObject({
    definition: comExcecao,
    exceptions_version: 0,
  });
  const edicao = await a.comando("editarEvento", {
    entity_id: id,
    observed_version: 2,
    changes: { location: { seen: "", next: "Sala Verde" } },
  });
  expect(edicao.corpo.receipt).toMatchObject({ result: "applied" });
  expect((await a.consulta("detalheDoEvento", { id })).corpo.data.definition).toEqual({
    ...comExcecao,
    location: "Sala Verde",
  });
});

it("mostra no Painel de domingo os próximos compromissos até o domingo seguinte", async () => {
  const deslocamento =
    Date.parse("2027-03-22T01:00:00.000Z") - Date.parse(ambiente.relogio.agora());
  ambiente.relogio.avancar(deslocamento);
  try {
    const segunda = ambiente.novoId();
    const horario = { ...definicao.schedule, date: "2027-03-22", time: "09:00" };
    const evento = { ...definicao, recurrence: null, schedule: horario, exceptions: [] };
    expect((await criar(evento, segunda)).corpo.receipt.result).toBe("applied");
    expect(
      (await criar({ ...evento, schedule: { ...horario, date: "2027-03-28" } })).corpo.receipt
        .result,
    ).toBe("applied");
    expect((await a.consulta("agendaDoPainel")).corpo.data).toMatchObject({
      starts_on: "2027-03-15",
      today: "2027-03-21",
      occurrences: [{ event_id: segunda }],
    });
  } finally {
    ambiente.relogio.avancar(-deslocamento);
  }
});

it("projeta presença de descrição, herda metadados ausentes e só entrega o texto no detalhe", async () => {
  const base = { ...definicao, location: "Sala sintética", description: "Descrição sintética" };
  const id = await criarComExcecao(base);
  const resposta = (await semana()).corpo.data;
  expect(resposta.occurrences[0]).toMatchObject({
    original_date: excecao.original_date,
    location: base.location,
    has_description: true,
  });
  expect(resposta.occurrences.every((ocorrencia: object) => !("description" in ocorrencia))).toBe(
    true,
  );
  const detalhe = (await a.consulta("detalheDoEvento", { id })).corpo.data;
  expect(detalhe.definition.description).toBe(base.description);
});

it("a agenda recusa o movimento de um horário visto na semana antes de outra edição", async () => {
  const id = ambiente.novoId();
  const schedule = { ...definicao.schedule, date: "2027-03-17" };
  const visto = { schedule, recurrence: null };
  expect((await criar({ ...definicao, ...visto }, id)).corpo.receipt.result).toBe("applied");
  const atual = { ...visto, schedule: { ...schedule, date: "2027-03-19", time: "15:00" } };
  expect(
    (
      await a.comando("editarEvento", {
        entity_id: id,
        observed_version: 1,
        changes: {
          quando: { seen: visto, next: atual },
          exceptions_version: { seen: 0, next: null },
        },
      })
    ).corpo.receipt.result,
  ).toBe("applied");

  const recibo = (
    await a.comando("editarEvento", {
      entity_id: id,
      observed_version: 2,
      changes: {
        quando: { seen: atual, next: atual },
        exceptions_version: { seen: 0, next: null },
        ocorrencia_vista: { seen: null, next: { original_date: schedule.date, schedule } },
      },
    })
  ).corpo.receipt;

  expect(recibo).toMatchObject({ result: "conflict", version: 2, change_number: null });
  expect((await a.consulta("detalheDoEvento", { id })).corpo.data).toMatchObject({
    version: 2,
    definition: { schedule: atual.schedule },
  });
});

it("a agenda retorna conflito para a ocorrência que estava visível e foi cancelada", async () => {
  const id = ambiente.novoId();
  expect((await criar(definicao, id)).corpo.receipt.result).toBe("applied");
  const original_date = "2027-03-17";
  const chave = "exception_2027_03_17";
  expect(
    (
      await a.comando("editarOcorrencia", {
        entity_id: id,
        observed_version: 1,
        changes: { quando: guardaDoHorario, [chave]: { seen: null, next: { replacement: null } } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");

  const schedule = { ...definicao.schedule, date: original_date };
  const recibo = (
    await a.comando("editarOcorrencia", {
      entity_id: id,
      observed_version: 2,
      changes: {
        quando: guardaDoHorario,
        [chave]: {
          seen: { replacement: null },
          next: { replacement: { title: "Outro título", category: "work", schedule } },
        },
        ocorrencia_vista: { seen: null, next: { original_date, schedule } },
      },
    })
  ).corpo.receipt;

  expect(recibo).toMatchObject({ result: "conflict", version: 2, change_number: null });
  expect((await a.consulta("detalheDoEvento", { id })).corpo.data.definition.exceptions).toEqual([
    { original_date, replacement: null },
  ]);
});

it("uma série antiga com fuso de deslocamento fixo não impede a leitura da semana", async () => {
  const id = ambiente.novoId();
  expect((await criar(definicao, id)).corpo.receipt.result).toBe("applied");
  const valido = ambiente.novoId();
  expect((await criar({ ...definicao, title: "Evento válido" }, valido)).corpo.receipt.result).toBe(
    "applied",
  );
  await ambiente.comoAdmin(
    "UPDATE agenda_events SET definition = $1 WHERE owner_id = $2 AND id = $3",
    [
      JSON.stringify({ ...definicao, schedule: { ...definicao.schedule, time_zone: "+03:00" } }),
      a.titular,
      id,
    ],
  );
  const resposta = await semana();
  expect(resposta.status).toBe(200);
  expect(resposta.corpo.data).toMatchObject({ unsupported_time_zone: true });
  expect(
    resposta.corpo.data.occurrences.some(
      (ocorrencia: { event_id?: string }) => ocorrencia.event_id === valido,
    ),
  ).toBe(true);
  expect(
    resposta.corpo.data.occurrences.some(
      (ocorrencia: { event_id?: string }) => ocorrencia.event_id === id,
    ),
  ).toBe(false);
});
