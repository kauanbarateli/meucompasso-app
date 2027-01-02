/**
 * O mesmo envelope no serviço e no app local, com o mesmo relógio: o recibo, ou a recusa, e as
 * leituras da Agenda própria têm de sair iguais. Só dados inventados.
 */
import { montarAreaDeAgenda } from "@app/agenda/local";
import { criarAgendaNoServidor } from "@app/agenda/servidor";
import { fuso } from "@app/base/tempo";
import type { Comando, Operacao } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import type { Recibo } from "@app/sync/protocolo";
import { montarAreaDeTarefas } from "@app/tarefas/local";
import { tarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import { textosAtuais } from "../../web/legal/textos.ts";

const modulos: ModuloNoServidor[] = [];
modulos.push(
  contaNoServidor,
  tarefasNoServidor,
  criarAgendaNoServidor(() => {}),
);

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos, conta: contaNoServidor });
});
afterAll(() => ambiente?.fechar());

/** O número da mudança e o canal são de cada lado; o resto do recibo é o mesmo. */
const comparavel = ({ change_number, last_change, ...recibo }: Recibo) => ({
  ...recibo,
  gravou: change_number !== null,
  last_change: last_change && { at: last_change.at },
});

const visto = (campo: string, seen: unknown, next: unknown) =>
  ({ [campo]: { seen, next } }) as Comando["changes"];
const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(campos).map(([nome, next]) => [nome, { next }]),
  ) as Comando["changes"];

const zona = "America/Sao_Paulo";
const horario = (date: string, time: string | null = "10:00") => ({
  date,
  time_zone: zona,
  time,
  duration_minutes: time === null ? null : 60,
});
const quando = (date: string, recurrence: unknown = null, time: string | null = "10:00") => ({
  schedule: horario(date, time),
  recurrence,
});
const diario = (until: string | null) => ({ frequency: "daily", until });
const compromisso = (title: string, quandoE: unknown) => ({
  title,
  category: "work",
  location: "Sala 2",
  description: "Pauta inventada",
  quando: quandoE,
});

async function doisLados() {
  const pessoa: Pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  const local = abrirDadosLocais({
    conta: pessoa.titular,
    armazem: armazemDoMac().porta,
    areas: [montarAreaDeTarefas({ excluidasVencem: false }), montarAreaDeAgenda()],
    relogio: ambiente.relogio,
    fuso: () => fuso(zona),
  });
  const ids = new Map<string, string>();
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
      expect({ nome, parametros, codigo: aqui.codigo, dados: aqui.resposta }).toEqual({
        nome,
        parametros,
        codigo: null,
        dados: servidor.corpo.data,
      });
    } else {
      expect({ nome, parametros, codigo: aqui.codigo }).toEqual({
        nome,
        parametros,
        codigo: servidor.corpo.error.code,
      });
    }
  }

  async function enviar(envelope: Record<string, unknown>) {
    const servidor = await pessoa.enviar(envelope);
    const aqui = await noAparelho(() => local.enviar(envelope as unknown as Operacao));
    const { command } = envelope;
    if (servidor.corpo.receipt) {
      expect({ command, codigo: aqui.codigo }).toEqual({ command, codigo: null });
      expect({ command, ...comparavel(aqui.resposta as Recibo) }).toEqual({
        command,
        ...comparavel(servidor.corpo.receipt),
      });
    } else {
      expect({ command, codigo: aqui.codigo }).toEqual({
        command,
        codigo: servidor.corpo.error.code,
      });
    }
    resultados.push(servidor.corpo.receipt?.result ?? servidor.corpo.error.code);
    ambiente.relogio.avancar(1000);
  }

  const id = (apelido: string) => {
    const atual = ids.get(apelido) ?? ambiente.novoId();
    ids.set(apelido, atual);
    return atual;
  };
  async function pedir(
    command: string,
    apelido: string,
    observed_version: number | null,
    changes: Comando["changes"] = {},
  ) {
    const envelope = pessoa.envelope(command, {
      entity_id: id(apelido),
      observed_version,
      changes,
    });
    await enviar(envelope);
    return envelope;
  }

  /** As leituras de período e cada registro que já existiu, dos dois lados. */
  async function conferirLeituras() {
    for (const nome of ["agendaDoPainel", "agendaDoSeuDia"]) await mesmaConsulta(nome);
    for (const date of ["2026-03-16", "2024-02-07", "2029-08-15"]) {
      await mesmaConsulta("semanaDaAgenda", { date });
      await mesmaConsulta("mesDaAgenda", { date });
    }
    await mesmaConsulta("semanaDaAgenda");
    await mesmaConsulta("mesDaAgenda");
    for (const [apelido, valor] of ids) {
      if (apelido.startsWith("tarefa")) await mesmaConsulta("reservasDaTarefa", { id: valor });
      else if (apelido.startsWith("reserva"))
        await mesmaConsulta("detalheDaReserva", { id: valor });
      else await mesmaConsulta("detalheDoEvento", { id: valor });
    }
  }

  return { enviar, pedir, id, conferirLeituras, resultados };
}

describe("Agenda própria: o app local e o serviço respondem igual", () => {
  it("evento: criar, editar, conflitar, excluir e restaurar", async () => {
    const { enviar, pedir, conferirLeituras, resultados } = await doisLados();
    const criada = await pedir(
      "criarEvento",
      "reuniao",
      null,
      novos(compromisso("Reunião", quando("2026-03-17"))),
    );
    await enviar(criada);
    await pedir("criarEvento", "antigo", null, novos(compromisso("Antigo", quando("2024-02-07"))));
    await pedir("criarEvento", "distante", null, novos(compromisso("Longe", quando("2029-08-15"))));
    await pedir(
      "criarEvento",
      "inteiro",
      null,
      novos(compromisso("Dia inteiro", quando("2026-03-16", null, null))),
    );
    await pedir(
      "criarEvento",
      "sem-fim",
      null,
      novos(compromisso("Sem ocorrência", quando("2026-03-20", diario("2026-03-19")))),
    );
    const outro = (titulo: string) => novos(compromisso(titulo, quando("2026-03-17")));
    await pedir("criarEvento", "reuniao", null, outro("De novo"));
    await pedir("editarEvento", "reuniao", 1, visto("title", "Reunião", "Retorno"));
    await pedir("editarEvento", "reuniao", 1, visto("title", "Reunião", "Outra"));
    await pedir("editarEvento", "reuniao", 1, visto("location", "Sala 2", "Sala 9"));
    await pedir("editarEvento", "nada", 1, visto("title", "a", "b"));
    await conferirLeituras();
    await pedir("excluirEvento", "reuniao", 1, visto("delete_version", 1, null));
    await pedir("excluirEvento", "reuniao", 3, visto("delete_version", 3, null));
    await conferirLeituras();
    await pedir("criarEvento", "reuniao", null, outro("Por cima"));
    await pedir("restaurarEvento", "reuniao", 4, visto("deleted_version", 4, null));
    await pedir("restaurarEvento", "reuniao", 5, visto("deleted_version", 5, null));
    await conferirLeituras();
    expect(new Set(resultados)).toEqual(new Set(["applied", "conflict", "rejected"]));
  });

  it("série: um dia só, todos, e o que não vale", async () => {
    const { pedir, conferirLeituras, resultados } = await doisLados();
    const serie = quando("2026-03-16", diario(null));
    const dia = (data: string, seen: unknown, next: unknown) => ({
      quando: { seen: serie, next: serie },
      [`exception_${data.replaceAll("-", "_")}`]: { seen, next },
    });
    const movido = {
      replacement: {
        title: "Só hoje",
        category: "study",
        schedule: horario("2026-03-18", "15:00"),
      },
    };
    const apagado = { replacement: null };
    await pedir("criarEvento", "serie", null, novos(compromisso("Rotina", serie)));
    await pedir("editarOcorrencia", "serie", 1, dia("2026-03-18", null, movido) as never);
    await pedir("editarOcorrencia", "serie", 2, dia("2026-03-19", null, apagado) as never);
    await pedir("editarOcorrencia", "serie", 1, dia("2026-03-18", null, movido) as never);
    await pedir("editarOcorrencia", "serie", 3, dia("2026-03-10", null, apagado) as never);
    await pedir("editarOcorrencia", "serie", 3, {
      ...(dia("2026-03-20", null, { replacement: null }) as Comando["changes"]),
      ocorrencia_vista: {
        seen: null,
        next: { original_date: "2026-03-20", schedule: horario("2026-03-20", "11:00") },
      },
    } as never);
    await conferirLeituras();
    const novaSerie = quando("2026-03-17", { frequency: "weekly", weekdays: [4, 2], until: null });
    await pedir("editarEvento", "serie", 3, {
      quando: { seen: serie, next: novaSerie },
      exceptions_version: { seen: 1, next: null },
    } as never);
    await pedir("editarEvento", "serie", 3, {
      quando: { seen: serie, next: novaSerie },
      exceptions_version: { seen: 3, next: null },
    } as never);
    await conferirLeituras();
    expect(resultados.filter((r) => r === "applied")).toHaveLength(4);
  });

  it("reserva de tarefa: concluir mantém, excluir esconde e restaurar devolve", async () => {
    const { pedir, id, conferirLeituras, resultados } = await doisLados();
    const tarefa = { title: "Relatório", description: "", due_on: "2026-03-20" };
    await pedir("criarTarefa", "tarefa", null, novos(tarefa));
    const reservar = (date: string, time: string) =>
      novos({ task_id: id("tarefa"), quando: horario(date, time) });
    await pedir("criarReserva", "reserva-a", null, reservar("2026-03-16", "16:00"));
    await pedir("criarReserva", "reserva-b", null, reservar("2026-03-18", "09:00"));
    await pedir("criarReserva", "reserva-a", null, reservar("2026-03-19", "09:00"));
    await pedir(
      "criarReserva",
      "reserva-c",
      null,
      novos({ task_id: ambiente.novoId(), quando: horario("2026-03-18") }),
    );
    await pedir(
      "moverReserva",
      "reserva-b",
      1,
      visto("quando", horario("2026-03-18", "09:00"), horario("2026-03-18", "11:00")),
    );
    await conferirLeituras();
    await pedir("concluirTarefa", "tarefa", 1, visto("status", "open", "done"));
    await conferirLeituras();
    await pedir("excluirReserva", "reserva-a", 1, visto("delete_version", 1, null));
    await conferirLeituras();
    await pedir("excluirTarefa", "tarefa", 2, {});
    await pedir("moverReserva", "reserva-b", 2, {
      quando: { seen: horario("2026-03-18", "11:00"), next: horario("2026-03-18", "12:00") },
    } as never);
    await conferirLeituras();
    await pedir("restaurarTarefa", "tarefa", 3, visto("deleted", true, false));
    await pedir("restaurarReserva", "reserva-a", 2, visto("deleted_version", 2, null));
    await conferirLeituras();
    expect(resultados.filter((r) => r === "applied").length).toBeGreaterThan(6);
  });
});
