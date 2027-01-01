/** O bloco de hoje, concluir e reabrir, pela API. */
import { fuso, instante } from "@app/base/tempo";
import type { Ambiente, Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { tarefasNoServidor } from "../servidor.ts";
import { abrirTarefas, criacao, criar } from "./apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirTarefas();
});
beforeEach(async () => {
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

// O relógio das suítes parte de 16/03/2026, 11h em São Paulo.
const ONTEM = "2026-03-15";
const HOJE = "2026-03-16";
const AMANHA = "2026-03-17";

const doDia = async (pessoa: Pessoa) => (await pessoa.consulta("tarefasDeHoje")).corpo.data;
const detalhe = async (pessoa: Pessoa, id: string) =>
  (await pessoa.consulta("detalheDaTarefa", { id })).corpo.data;

const mudarSituacao = (
  pessoa: Pessoa,
  comando: "concluirTarefa" | "reabrirTarefa",
  id: string,
  versao: number,
) => {
  const [seen, next] = comando === "concluirTarefa" ? ["open", "done"] : ["done", "open"];
  return pessoa.comando(comando, {
    entity_id: id,
    observed_version: versao,
    changes: { status: { seen, next } },
  });
};

describe("criação completa", () => {
  it.each(["title", "description", "due_on"])("recusa a criação sem %s", async (campo) => {
    const changes = criacao({ title: "Enviar proposta" });
    delete changes[campo];

    const resposta = await a.comando("criarTarefa", { changes });

    expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "invalido" });
    expect((await a.consulta("listaDeTarefas")).corpo.data.tarefas).toEqual([]);
  });

  it("nasce em aberto, e a situação não se informa na criação", async () => {
    const id = await criar(ambiente, a, { title: "Enviar proposta" });
    expect((await detalhe(a, id)).status).toBe("open");

    const resposta = await a.comando("criarTarefa", { changes: criacao({ status: "done" }) });

    expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "invalido" });
  });
});

describe("fonte do assistente", () => {
  it("usa a mesma contagem do Painel e não lê tarefas de outra conta", async () => {
    const b = await ambiente.pessoa();
    await criar(ambiente, a, { title: "Hoje A", due_on: HOJE });
    await criar(ambiente, b, { title: "Hoje B", due_on: HOJE });
    const fonte = tarefasNoServidor.perguntas[0];
    if (!fonte) throw new Error("Fonte de Tarefas ausente.");
    const resposta = await ambiente.banco.lerComoPessoa(a.titular, (banco) =>
      fonte.ler({
        banco,
        titular: a.titular,
        fuso: fuso("America/Sao_Paulo"),
        agora: ambiente.relogio.agora(),
      }),
    );
    expect(resposta.total).toBe((await doDia(a)).abertas);
    expect(resposta.registros.map((item) => item.titulo)).toEqual(["Hoje A"]);
    expect(resposta.registros[0]?.destino).toMatch(/^\/tarefas\?tarefa=/);
  });
});

describe("bloco de hoje", () => {
  it("traz a de hoje e a de ontem aberta, com a atrasada na frente", async () => {
    await criar(ambiente, a, { title: "De hoje", due_on: HOJE });
    await criar(ambiente, a, { title: "De ontem", due_on: ONTEM });
    await criar(ambiente, a, { title: "De amanhã", due_on: AMANHA });
    await criar(ambiente, a, { title: "Sem data" });

    expect(await doDia(a)).toMatchObject({
      hoje: HOJE,
      fuso: "America/Sao_Paulo",
      abertas: 2,
      concluidas: 0,
      tarefas: [
        { title: "De ontem", atrasada: true, status: "open", version: 1 },
        { title: "De hoje", atrasada: false, status: "open", version: 1 },
      ],
    });
  });

  it("vem vazio para quem não tem tarefa, e não mostra a de outra conta", async () => {
    const b = await ambiente.pessoa();
    await criar(ambiente, a, { title: "De A", due_on: HOJE });

    expect(await doDia(b)).toMatchObject({ tarefas: [], abertas: 0, concluidas: 0 });
  });

  it("segue o fuso da conta perto da meia-noite, e não o do serviço", async () => {
    // Fuso do processo das suítes: Pacific/Kiritimati. Aqui já é dia 18 em UTC+14.
    const b = await ambiente.pessoa({ fuso: "Pacific/Auckland" });
    const partida = ambiente.relogio.agora();
    ambiente.relogio.avancar(Date.parse(instante("2026-03-17T02:59:00Z")) - Date.parse(partida));
    await criar(ambiente, a, { title: "De A no dia 16", due_on: HOJE });
    await criar(ambiente, b, { title: "De B no dia 16", due_on: HOJE });

    // 23h59 do dia 16 em São Paulo; 15h59 do dia 17 em Auckland.
    expect(await doDia(a)).toMatchObject({ hoje: HOJE, tarefas: [{ atrasada: false }] });
    expect(await doDia(b)).toMatchObject({ hoje: AMANHA, tarefas: [{ atrasada: true }] });

    ambiente.relogio.avancar(60_000);
    expect(await doDia(a)).toMatchObject({ hoje: AMANHA, tarefas: [{ atrasada: true }] });
    ambiente.relogio.avancar(Date.parse(partida) - Date.parse(ambiente.relogio.agora()));
  });
});

describe("concluir e reabrir", () => {
  it("muda a situação, sobe a versão e continua certo na leitura seguinte", async () => {
    const id = await criar(ambiente, a, { title: "Enviar proposta", due_on: HOJE });

    const conclusao = await mudarSituacao(a, "concluirTarefa", id, 1);

    expect(conclusao.corpo.receipt).toMatchObject({ result: "applied", version: 2 });
    expect(await doDia(a)).toMatchObject({
      abertas: 0,
      concluidas: 1,
      tarefas: [{ id, status: "done", version: 2 }],
    });

    const reabertura = await mudarSituacao(a, "reabrirTarefa", id, 2);

    expect(reabertura.corpo.receipt).toMatchObject({ result: "applied", version: 3 });
    expect(await doDia(a)).toMatchObject({
      abertas: 1,
      concluidas: 0,
      tarefas: [{ id, status: "open", version: 3 }],
    });
  });

  it("mantém no bloco a atrasada concluída hoje, e reabrir a devolve como atrasada", async () => {
    await criar(ambiente, a, { title: "De hoje", due_on: HOJE });
    const id = await criar(ambiente, a, { title: "De ontem", due_on: ONTEM });

    await mudarSituacao(a, "concluirTarefa", id, 1);

    expect(await doDia(a)).toMatchObject({
      abertas: 1,
      concluidas: 1,
      tarefas: [
        { title: "De ontem", atrasada: false, status: "done", version: 2 },
        { title: "De hoje", atrasada: false },
      ],
    });

    await mudarSituacao(a, "reabrirTarefa", id, 2);

    expect(await doDia(a)).toMatchObject({
      abertas: 2,
      concluidas: 0,
      tarefas: [
        { title: "De ontem", atrasada: true, status: "open", version: 3 },
        { title: "De hoje", atrasada: false },
      ],
    });
  });

  // Em cada caso o dia da conta e o dia em UTC divergem, e o serviço roda em UTC+14.
  it.each([
    // Conclui às 23h59 do dia 16; um minuto depois é dia 17 na conta.
    ["America/Sao_Paulo", "2026-03-17T02:59:00Z", ONTEM],
    // Conclui às 23h30 do dia 16, quando em UTC ainda é cedo no dia 16.
    ["Pacific/Auckland", "2026-03-16T10:30:00Z", ONTEM],
  ])("tira a atrasada concluída quando o dia vira em %s", async (regiao, momento, prazo) => {
    const b = await ambiente.pessoa({ fuso: regiao });
    const partida = ambiente.relogio.agora();
    const irPara = (quando: string) =>
      ambiente.relogio.avancar(Date.parse(quando) - Date.parse(ambiente.relogio.agora()));
    try {
      irPara(momento);
      const id = await criar(ambiente, b, { title: "De ontem", due_on: prazo });
      await mudarSituacao(b, "concluirTarefa", id, 1);
      expect(await doDia(b)).toMatchObject({ hoje: HOJE, concluidas: 1, tarefas: [{ id }] });

      irPara(new Date(Date.parse(momento) + 31 * 60_000).toISOString());

      expect(await doDia(b)).toMatchObject({ hoje: AMANHA, concluidas: 0, tarefas: [] });
      expect((await detalhe(b, id)).status).toBe("done");
    } finally {
      irPara(partida);
    }
  });

  it("devolve o recibo original na repetição, com uma mudança só", async () => {
    const id = await criar(ambiente, a, { title: "Uma vez", due_on: HOJE });
    const envelope = a.envelope("concluirTarefa", {
      entity_id: id,
      observed_version: 1,
      changes: { status: { seen: "open", next: "done" } },
    });
    const primeira = await a.enviar(envelope);

    const segunda = await a.enviar(envelope);

    expect(segunda.corpo.receipt).toEqual(primeira.corpo.receipt);
    expect((await detalhe(a, id)).version).toBe(2);
  });

  it("aplica sobre uma edição do título que a tela ainda não tinha visto", async () => {
    const id = await criar(ambiente, a, { title: "Antes", due_on: HOJE });
    await a.comando("editarTarefa", {
      entity_id: id,
      observed_version: 1,
      changes: { title: { seen: "Antes", next: "Depois" } },
    });

    const resposta = await mudarSituacao(a, "concluirTarefa", id, 1);

    expect(resposta.corpo.receipt).toMatchObject({ result: "applied", version: 3 });
    expect(await detalhe(a, id)).toMatchObject({ title: "Depois", status: "done" });
  });

  it.each([
    [
      "concluir com a situação aberta",
      "concluirTarefa",
      { status: { seen: "open", next: "open" } },
    ],
    [
      "reabrir com a situação concluída",
      "reabrirTarefa",
      { status: { seen: "open", next: "done" } },
    ],
    ["concluir sem dizer o que via", "concluirTarefa", { status: { next: "done" } }],
    [
      "concluir e trocar o título junto",
      "concluirTarefa",
      {
        status: { seen: "open", next: "done" },
        title: { seen: "Base", next: "Outra" },
      },
    ],
    ["editar a situação", "editarTarefa", { status: { seen: "open", next: "done" } }],
  ])("recusa %s", async (_caso, comando, changes) => {
    const id = await criar(ambiente, a, { title: "Base", due_on: HOJE });

    const resposta = await a.comando(comando, { entity_id: id, observed_version: 1, changes });

    expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "invalido" });
    expect(await detalhe(a, id)).toMatchObject({ title: "Base", status: "open", version: 1 });
  });
});
