/**
 * O mesmo envelope no serviço e no aparelho, com o mesmo relógio: o recibo e as quatro
 * consultas têm de sair iguais.
 */
import { fuso } from "@app/base/tempo";
import type { Comando, Operacao } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import type { Recibo } from "@app/sync/protocolo";
import type { Ambiente, Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import { areaDeTarefas } from "../local.ts";
import { abrirTarefas } from "./apoio.ts";

const DIA = 24 * 60 * 60 * 1000;

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirTarefas();
});
afterAll(() => ambiente?.fechar());

/** O número da mudança e o canal são de cada lado; o resto do recibo é o mesmo. */
const comparavel = ({ change_number, last_change, ...recibo }: Recibo) => ({
  ...recibo,
  gravou: change_number !== null,
  last_change: last_change && { at: last_change.at },
});

async function doisLados() {
  const pessoa: Pessoa = await ambiente.pessoa();
  const disco = armazemDoMac();
  const local = abrirDadosLocais({
    conta: pessoa.titular,
    armazem: disco.porta,
    areas: [areaDeTarefas],
    relogio: ambiente.relogio,
    fuso: () => fuso("America/Sao_Paulo"),
  });
  const conhecidas = new Set<string>();
  const resultados: string[] = [];

  async function noAparelho(pedido: () => Promise<unknown>) {
    try {
      return { resposta: await pedido(), codigo: null };
    } catch (erro) {
      return { resposta: null, codigo: (erro as { codigo: string }).codigo };
    }
  }

  async function mesmaConsulta(nome: string, parametros: Record<string, string> = {}) {
    const servidor = await pessoa.consulta(nome, parametros);
    const aqui = await noAparelho(() => local.consultar(nome, parametros));
    if (servidor.status === 200) {
      expect({ nome, parametros, dados: aqui.resposta }).toEqual({
        nome,
        parametros,
        dados: servidor.corpo.data,
      });
    } else {
      expect(aqui.codigo).toBe(servidor.corpo.error.code);
    }
  }

  async function mesmasConsultas() {
    await mesmaConsulta("listaDeTarefas");
    for (const status of ["open", "in_progress", "paused", "done", "cancelled", "deleted"])
      await mesmaConsulta("listaDeTarefas", { status });
    await mesmaConsulta("tarefasDeHoje");
    await mesmaConsulta("tarefasDoSeuDia");
    for (const id of conhecidas) await mesmaConsulta("detalheDaTarefa", { id });
  }

  async function enviar(envelope: Record<string, unknown>) {
    const servidor = await pessoa.enviar(envelope);
    const aqui = await noAparelho(() => local.enviar(envelope as unknown as Operacao));
    if (servidor.corpo.receipt) {
      expect(comparavel(aqui.resposta as Recibo)).toEqual(comparavel(servidor.corpo.receipt));
    } else {
      expect(aqui.codigo).toBe(servidor.corpo.error.code);
    }
    resultados.push(servidor.corpo.receipt?.result ?? servidor.corpo.error.code);
    await mesmasConsultas();
    ambiente.relogio.avancar(1000);
    return (servidor.corpo.receipt ?? null) as Recibo | null;
  }

  async function passo(
    command: string,
    entity_id: string,
    observed_version: number | null,
    changes: Comando["changes"] = {},
    extra: Record<string, unknown> = {},
  ) {
    const envelope = pessoa.envelope(command, {
      entity_id,
      observed_version,
      changes,
      ...extra,
    });
    return { envelope, recibo: await enviar(envelope) };
  }

  async function criar(campos: Record<string, unknown> = {}) {
    const id = ambiente.novoId();
    conhecidas.add(id);
    const todos = { title: "Tarefa inventada", description: "", due_on: null, ...campos };
    const changes = Object.fromEntries(
      Object.entries(todos).map(([nome, next]) => [nome, { next }]),
    );
    const { envelope, recibo } = await passo("criarTarefa", id, null, changes);
    return { id, envelope, recibo };
  }

  /** Igualdade entre duas recusas não prova nada: cada cenário diz quantos envios valeram. */
  const aplicados = () => resultados.filter((resultado) => resultado === "applied").length;

  return { enviar, passo, criar, aplicados };
}

const situacao = (de: string, para: string) => ({ status: { seen: de, next: para } });
const titulo = (de: string, para: string) => ({ title: { seen: de, next: para } });
const movimento = (origem: string, coluna: string, antesDe: string | null = null) => ({
  board_move: { seen: null, next: { source_column: origem, column: coluna, before_id: antesDe } },
});

describe("Tarefas no aparelho e no serviço", () => {
  it("criam, editam e recusam igual", async () => {
    const { enviar, passo, criar, aplicados } = await doisLados();
    const a = await criar({ title: "Regar as plantas", due_on: "2026-03-16", due_time: "09:00" });
    await criar({ title: "Revisar a lista", due_on: "2026-03-10" });
    await criar({ title: "Semana que vem", due_on: "2026-03-25", description: "sem pressa" });
    await criar({ title: "" });
    await criar({ due_on: "2026-02-31" });
    await criar({ due_time: "10:00" });
    await passo("criarTarefa", a.id, null, {
      title: { next: "Outra" },
      description: { next: "" },
      due_on: { next: null },
    });

    await passo("editarTarefa", a.id, 1, titulo("Regar as plantas", "Regar"));
    // Versão antiga: o mesmo campo conflita e um campo que não mudou junta.
    await passo("editarTarefa", a.id, 1, titulo("Regar as plantas", "Molhar"));
    await passo("editarTarefa", a.id, 1, { description: { seen: "", next: "na varanda" } });
    await passo("editarTarefa", a.id, 3, {
      due_on: { seen: "2026-03-16", next: null },
      due_time: { seen: "09:00", next: null },
    });
    await passo("editarTarefa", ambiente.novoId(), 1, titulo("a", "b"));
    await passo("editarTarefa", a.id, null, titulo("Regar", "Sem versão"));
    await passo("editarTarefa", a.id, 4, { title: { next: "sem o visto" } });

    // Repetição, o mesmo identificador com outro conteúdo e envio fora de ordem.
    await enviar(a.envelope);
    await enviar({
      ...a.envelope,
      changes: { title: { next: "Trocado" }, description: { next: "" }, due_on: { next: null } },
    });
    await passo("editarTarefa", a.id, 4, titulo("Regar", "x"), { after: ambiente.novoId() });
    expect(aplicados()).toBeGreaterThanOrEqual(6);
  });

  it("mudam a situação e encadeiam igual", async () => {
    const { passo, criar, aplicados } = await doisLados();
    const a = await criar({ due_on: "2026-03-16" });
    const b = await criar({ due_on: "2026-03-01" });

    await passo("pausarTarefa", a.id, 1, situacao("open", "paused"));
    await passo("iniciarTarefa", a.id, 1, situacao("open", "in_progress"));
    await passo("pausarTarefa", a.id, 2, situacao("in_progress", "paused"));
    await passo("concluirTarefa", a.id, 3, situacao("paused", "done"));
    await passo("concluirTarefa", a.id, 3, situacao("paused", "done"));
    await passo("reabrirTarefa", a.id, 4, situacao("done", "open"));
    await passo("concluirTarefa", b.id, 1, situacao("open", "done"));

    const primeira = await passo("iniciarTarefa", a.id, 5, situacao("open", "in_progress"));
    await passo("pausarTarefa", a.id, 5, situacao("in_progress", "paused"), {
      after: primeira.envelope.operation_id,
    });
    const recusada = await passo("concluirTarefa", a.id, 1, titulo("x", "y"));
    await passo("reabrirTarefa", a.id, 7, situacao("done", "open"), {
      after: recusada.envelope.operation_id,
    });
    await passo("cancelarTarefa", a.id, 7, situacao("paused", "cancelled"));
    await passo("reabrirTarefa", a.id, 8, situacao("cancelled", "open"));
    expect(aplicados()).toBeGreaterThanOrEqual(10);
  });

  it("movem no Quadro igual", async () => {
    const { passo, criar, aplicados } = await doisLados();
    const a = await criar({ title: "A" });
    const b = await criar({ title: "B" });
    const c = await criar({ title: "C" });

    await passo("moverTarefa", a.id, 1, movimento("open", "in_progress"));
    await passo("moverTarefa", b.id, 1, movimento("open", "in_progress", a.id));
    await passo("moverTarefa", c.id, 1, movimento("open", "done"));
    await passo("moverTarefa", c.id, 2, movimento("done", "open", b.id));
    await passo("moverTarefa", a.id, 1, movimento("open", "done"));
    await passo("cancelarTarefa", a.id, 2, situacao("in_progress", "cancelled"));
    await passo("moverTarefa", a.id, 3, movimento("open", "done"));
    expect(aplicados()).toBeGreaterThanOrEqual(8);
  });

  it("excluem, restauram e vencem igual", async () => {
    const { passo, criar, aplicados } = await doisLados();
    const a = await criar({ title: "Vai e volta", due_on: "2026-03-16" });

    await passo("excluirTarefa", a.id, null);
    await passo("excluirTarefa", a.id, 1);
    await passo("editarTarefa", a.id, 2, titulo("Vai e volta", "excluída não edita"));
    await passo("restaurarTarefa", a.id, 2, { deleted: { seen: true, next: false } });
    await passo("restaurarTarefa", a.id, 2, { deleted: { seen: true, next: false } });
    const edicao = {
      deleted: { seen: true, next: false },
      ...titulo("Vai e volta", "Voltou"),
      due_on: { seen: "2026-03-16", next: "2026-03-18" },
      due_time: { seen: null, next: null },
    };
    await passo("restaurarTarefaEditada", a.id, 3, edicao);
    await passo("excluirTarefa", a.id, 3);
    await passo("restaurarTarefaEditada", a.id, 3, edicao);
    await passo("restaurarTarefaEditada", a.id, 4, edicao);
    await passo("excluirTarefa", a.id, 5);

    ambiente.relogio.avancar(31 * DIA);
    await passo("restaurarTarefa", a.id, 6, { deleted: { seen: true, next: false } });
    expect(aplicados()).toBeGreaterThanOrEqual(5);
  });
});
