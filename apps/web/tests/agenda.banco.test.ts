import { respostaSemanaDaAgenda } from "@app/agenda/contrato";
import { fuso } from "@app/base/tempo";
import { criarApi } from "@app/servidor/api";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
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

it("junta origens da série na semana e retira só a conta que precisa reconectar", async () => {
  const b = await ambiente.pessoa({ fuso: "America/New_York" });
  const conexoes = [ambiente.novoId(), ambiente.novoId(), ambiente.novoId()];
  const calendarios = [ambiente.novoId(), ambiente.novoId(), ambiente.novoId()];
  const mestres = [ambiente.novoId(), ambiente.novoId(), ambiente.novoId()];
  for (const [indice, titular] of [a.titular, a.titular, b.titular].entries()) {
    await ambiente.comoAdmin(
      `INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel)
       VALUES ($1,$2,'google',$3,$4,now(),now(),'web')`,
      [titular, conexoes[indice], `origem-${indice}`, `Conta ${indice}`],
    );
    await ambiente.comoAdmin(
      "INSERT INTO connection_permissions (owner_id,connection_id,permission,granted) VALUES ($1,$2,'consultar_eventos',true)",
      [titular, conexoes[indice]],
    );
    await ambiente.comoAdmin(
      `INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,changed_at,changed_channel)
       VALUES ($1,$2,$3,'calendario','Agenda',true,now(),'web')`,
      [titular, calendarios[indice], conexoes[indice]],
    );
    await ambiente.comoAdmin(
      `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,start_zone,end_zone,ical_uid,recurrence,changed_at)
       VALUES ($1,$2,$3,'serie','Encontro sintético','2026-03-09T15:00:00Z','2026-03-09T16:00:00Z',
         'America/New_York','America/New_York','uid-comum',ARRAY['RRULE:FREQ=WEEKLY;COUNT=3'],now())`,
      [titular, mestres[indice], calendarios[indice]],
    );
  }
  await ambiente.comoAdmin(
    `UPDATE google_events SET location='Sala da origem oculta',
      attendees='[{"name":"Pessoa da origem oculta","email":"oculta@exemplo.invalid","response":"accepted"}]'::jsonb, attendees_verified=true,
      meeting_url='https://oculta.exemplo.invalid/sala' WHERE owner_id=$1 AND id=$2`,
    [a.titular, mestres[0]],
  );
  await ambiente.comoAdmin(
    "UPDATE google_calendars SET synced_at='2026-03-16T12:00:00Z', sync_failures=1 WHERE owner_id=$1 AND id=$2",
    [a.titular, calendarios[0]],
  );
  const semanaInicial = await a.consulta("semanaDaAgenda", { date: "2026-03-16" });
  expect(semanaInicial.corpo.data.occurrences).toMatchObject([
    {
      title: "Encontro sintético",
      starts_at: "2026-03-16T15:00:00.000Z",
      external: {
        sources: expect.arrayContaining([
          expect.objectContaining({ connection_id: conexoes[0] }),
          expect.objectContaining({ connection_id: conexoes[1] }),
        ]),
      },
    },
  ]);
  const painel = await a.consulta("agendaDoPainel");
  expect(painel.corpo.data.occurrences).toMatchObject([
    {
      title: "Encontro sintético",
      external: {
        sources: expect.arrayContaining([
          expect.objectContaining({ connection_id: conexoes[0] }),
          expect.objectContaining({ connection_id: conexoes[1] }),
        ]),
      },
    },
  ]);
  expect(JSON.stringify(semanaInicial.corpo)).not.toContain(conexoes[2]);
  const lida = respostaSemanaDaAgenda.parse(semanaInicial.corpo.data);
  expect(lida.google?.accounts).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: conexoes[0], delayed_since: "2026-03-16T12:00:00.000Z" }),
    ]),
  );
  if (!lida.google) throw new Error("Faltou o filtro da Agenda.");
  const filtro = { own_visible: true, hidden_connections: [conexoes[0] as string] };
  const alteracao = await a.comando("alterarPreferenciaGoogle", {
    entity_id: a.titular,
    observed_version: lida.google.version,
    changes: { filter: { seen: lida.google.filter, next: filtro } },
  });
  expect(alteracao.corpo.receipt.result).toBe("applied");
  const filtrada = respostaSemanaDaAgenda.parse(
    (await a.consulta("semanaDaAgenda", { date: "2026-03-16" })).corpo.data,
  );
  const visivel = filtrada.occurrences.find((item) => !("busy" in item) && item.external);
  if (!visivel || "busy" in visivel || !visivel.external || !filtrada.google)
    throw new Error("Faltou o convite visível.");
  expect(visivel.external.sources).toMatchObject([{ connection_id: conexoes[1] }]);
  expect(JSON.stringify(visivel.external)).not.toMatch(
    /Sala da origem oculta|Pessoa da origem oculta|oculta@exemplo|oculta\.exemplo/,
  );
  expect(JSON.stringify(visivel.external)).not.toContain(conexoes[0]);
  const escolha = await a.comando("alterarPreferenciaGoogle", {
    entity_id: a.titular,
    observed_version: filtrada.google.version,
    changes: {
      category_change: {
        seen: null,
        next: { key: visivel.external.category_key, category: "work", seen: null },
      },
    },
  });
  expect(escolha.corpo.receipt.result).toBe("applied");
  const concorrente = await a.comando("alterarPreferenciaGoogle", {
    entity_id: a.titular,
    observed_version: filtrada.google.version,
    changes: {
      category_change: {
        seen: null,
        next: { key: visivel.external.category_key, category: "study", seen: null },
      },
    },
  });
  expect(concorrente.corpo.receipt.result).toBe("conflict");
  await ambiente.comoAdmin("UPDATE google_events SET id=$3 WHERE owner_id=$1 AND id=$2", [
    a.titular,
    mestres[1],
    ambiente.novoId(),
  ]);
  const refeita = respostaSemanaDaAgenda.parse(
    (await a.consulta("semanaDaAgenda", { date: "2026-03-16" })).corpo.data,
  );
  expect(refeita.occurrences).toMatchObject([{ category: "work" }]);
  expect(refeita.google?.filter).toEqual(filtro);
  const registro: readonly import("@app/servidor/modulo").ModuloNoServidor[] = MODULOS;
  const dadosDaAgenda = registro.find((modulo) => modulo.id === "agenda")?.dadosDaConta;
  if (!dadosDaAgenda || dadosDaAgenda.soNoAplicativo)
    throw new Error("Agenda não disponível para cópia.");
  const naConta = <T>(
    titular: typeof a.titular,
    fazer: (contexto: import("@app/servidor/modulo").Contexto) => Promise<T>,
  ) =>
    ambiente.banco.comoPessoa(titular, (banco) =>
      fazer({ banco, titular, fuso: fuso("America/New_York"), agora: ambiente.relogio.agora() }),
    );
  const copia = await naConta(a.titular, dadosDaAgenda.exportar);
  expect(copia).toMatchObject({
    preferencias_google: {
      filter: filtro,
      categories: { [visivel.external.category_key]: "work" },
    },
  });
  const indevida = await b.comando("alterarPreferenciaGoogle", {
    entity_id: a.titular,
    observed_version: 1,
    changes: { filter: { seen: { own_visible: true, hidden_connections: [] }, next: filtro } },
  });
  expect(indevida.corpo.receipt.result).not.toBe("applied");
  if (!refeita.google) throw new Error("Faltou a preferência salva.");
  const volta = await a.comando("alterarPreferenciaGoogle", {
    entity_id: a.titular,
    observed_version: refeita.google.version,
    changes: { filter: { seen: filtro, next: { own_visible: true, hidden_connections: [] } } },
  });
  expect(volta.corpo.receipt.result).toBe("applied");
  await ambiente.comoAdmin(
    "UPDATE connections SET status='needs_reconnect', reason='expired', needs_since=now() WHERE owner_id=$1 AND id=$2",
    [a.titular, conexoes[0]],
  );
  const depois = await a.consulta("semanaDaAgenda", { date: "2026-03-16" });
  expect(depois.corpo.data.occurrences).toMatchObject([
    {
      title: "Encontro sintético",
      external: { sources: [expect.objectContaining({ connection_id: conexoes[1] })] },
    },
  ]);
  expect(JSON.stringify(depois.corpo.data.occurrences)).not.toContain(conexoes[0]);
  await ambiente.comoAdmin(
    "INSERT INTO agenda_google_preferences (owner_id,version,own_visible,hidden_connections,categories,changed_at,changed_channel) VALUES ($1,2,true,'{}','{}',now(),'web')",
    [b.titular],
  );
  await naConta(a.titular, dadosDaAgenda.excluirDoTitular);
  const preferencias = await ambiente.comoAdmin(
    "SELECT owner_id FROM agenda_google_preferences WHERE owner_id IN ($1,$2)",
    [a.titular, b.titular],
  );
  expect(preferencias).toEqual([{ owner_id: b.titular }]);
});

it("substitui a ocorrência movida, descarta a cancelada e separa convites diferentes", async () => {
  const conexao = ambiente.novoId();
  const calendario = ambiente.novoId();
  await ambiente.comoAdmin(
    `INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel)
     VALUES ($1,$2,'google','origem','Conta sintética',now(),now(),'web')`,
    [a.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connection_permissions (owner_id,connection_id,permission,granted) VALUES ($1,$2,'consultar_eventos',true)",
    [a.titular, conexao],
  );
  await ambiente.comoAdmin(
    `INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,changed_at,changed_channel)
     VALUES ($1,$2,$3,'calendario','Agenda',true,now(),'web')`,
    [a.titular, calendario, conexao],
  );
  await ambiente.comoAdmin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,start_zone,end_zone,ical_uid,recurrence,changed_at)
     VALUES ($1,$2,$3,'serie','Encontro','2026-03-09T15:00Z','2026-03-09T16:00Z',
       'America/New_York','America/New_York','uid-serie',ARRAY['RRULE:FREQ=WEEKLY;COUNT=3'],now())`,
    [a.titular, ambiente.novoId(), calendario],
  );
  await ambiente.comoAdmin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,start_zone,end_zone,series_id,original_start,ical_uid,changed_at)
     VALUES ($1,$2,$3,'movida','Encontro','2026-03-17T15:00Z','2026-03-17T16:00Z',
       'America/New_York','America/New_York','serie','{"date_time":"2026-03-16T15:00:00.000Z"}'::jsonb,'uid-serie',now())`,
    [a.titular, ambiente.novoId(), calendario],
  );
  await ambiente.comoAdmin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,start_zone,end_zone,ical_uid,changed_at)
     VALUES ($1,$2,$3,'outra','Encontro','2026-03-17T15:00Z','2026-03-17T16:00Z',
       'America/New_York','America/New_York','outro-uid',now())`,
    [a.titular, ambiente.novoId(), calendario],
  );
  await ambiente.comoAdmin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,start_zone,end_zone,ical_uid,recurrence,changed_at)
     VALUES ($1,$2,$3,'serie-cancelada','Não exibir','2026-03-18T15:00Z','2026-03-18T16:00Z',
       'America/New_York','America/New_York','uid-cancelada',ARRAY['RRULE:FREQ=WEEKLY;COUNT=1'],now())`,
    [a.titular, ambiente.novoId(), calendario],
  );
  await ambiente.comoAdmin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,cancelled,series_id,original_start,changed_at)
     VALUES ($1,$2,$3,'instancia-cancelada',true,'serie-cancelada','{"date_time":"2026-03-18T15:00:00.000Z"}'::jsonb,now())`,
    [a.titular, ambiente.novoId(), calendario],
  );
  const resposta = await a.consulta("semanaDaAgenda", { date: "2026-03-16" });
  expect(resposta.corpo.data.occurrences).toHaveLength(2);
  expect(
    resposta.corpo.data.occurrences.map((item: { starts_at: string }) => item.starts_at),
  ).toEqual(["2026-03-17T15:00:00.000Z", "2026-03-17T15:00:00.000Z"]);
});

it("uma sessão só de ocupado não recebe os detalhes da origem conectada", async () => {
  const conexao = ambiente.novoId();
  const calendario = ambiente.novoId();
  await ambiente.comoAdmin(
    `INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel)
     VALUES ($1,$2,'google','origem','Conta confidencial',now(),now(),'web')`,
    [a.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connection_permissions (owner_id,connection_id,permission,granted) VALUES ($1,$2,'consultar_eventos',true)",
    [a.titular, conexao],
  );
  await ambiente.comoAdmin(
    `INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,changed_at,changed_channel)
     VALUES ($1,$2,$3,'calendario','Agenda',true,now(),'web')`,
    [a.titular, calendario, conexao],
  );
  await ambiente.comoAdmin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,start_zone,end_zone,ical_uid,location,attendees,meeting_url,recurrence,changed_at)
     VALUES ($1,$2,$3,'evento','Título reservado','2026-03-09T15:00Z','2026-03-09T16:00Z',
       'America/New_York','America/New_York','uid-reservado','Sala reservada',
       '[{"name":"Participante sintético","email":"pessoa@exemplo.invalid","response":"accepted"}]'::jsonb,
       'https://reuniao.exemplo.invalid/sala',ARRAY['RRULE:FREQ=WEEKLY;COUNT=4'],now())`,
    [a.titular, ambiente.novoId(), calendario],
  );
  await ambiente.comoAdmin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,cancelled,series_id,original_start,changed_at)
     VALUES ($1,$2,$3,'cancelada',true,'evento','{"date_time":"2026-03-23T15:00:00.000Z"}'::jsonb,now())`,
    [a.titular, ambiente.novoId(), calendario],
  );
  await ambiente.comoAdmin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,start_zone,end_zone,ical_uid,changed_at)
     VALUES ($1,$2,$3,'outro','Outro segredo','2026-03-16T15:00Z','2026-03-16T16:00Z','America/New_York','America/New_York','outro-uid',now())`,
    [a.titular, ambiente.novoId(), calendario],
  );
  const soOcupado = criarApi({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => ({
        titular: a.titular,
        canal: "mac",
        cliente: "sintetico",
        doAplicativo: true,
        capacidades: new Set(["agenda.ler"]),
      }),
    },
  });
  const url = new URL(`${ORIGEM}/api/v1/consultas/semanaDaAgenda`);
  url.searchParams.set("date", "2026-03-16");
  const resposta = await soOcupado.tratar(new Request(url));
  expect(resposta.status).toBe(200);
  const corpo = z.object({ data: respostaSemanaDaAgenda }).parse(await resposta.json());
  expect(corpo.data.occurrences).toMatchObject([
    { busy: true, starts_at: "2026-03-16T15:00:00.000Z" },
  ]);
  expect(corpo.data.occurrences).toHaveLength(1);
  expect(JSON.stringify(corpo)).not.toMatch(
    /RRULE|occurrence_key|uid-reservado|outro-uid|Outro segredo|Título reservado|Conta confidencial|Sala reservada|Participante sintético|pessoa@exemplo|reuniao\.exemplo/,
  );
  url.searchParams.set("date", "2026-03-23");
  const cancelada = z
    .object({ data: respostaSemanaDaAgenda })
    .parse(await (await soOcupado.tratar(new Request(url))).json());
  expect(cancelada.data.occurrences).toEqual([]);
  url.searchParams.set("date", "2026-03-30");
  const seguinte = z
    .object({ data: respostaSemanaDaAgenda })
    .parse(await (await soOcupado.tratar(new Request(url))).json());
  expect(seguinte.data.occurrences).toMatchObject([
    { busy: true, starts_at: "2026-03-30T15:00:00.000Z" },
  ]);
  expect(JSON.stringify([cancelada, seguinte])).not.toMatch(
    /RRULE|uid-reservado|Título reservado|Participante sintético|pessoa@exemplo/,
  );
});
