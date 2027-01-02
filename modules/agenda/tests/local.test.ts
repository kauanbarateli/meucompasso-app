/** A Agenda sobre a cópia do Mac e a tradução dos comandos para a fila. Só dados sintéticos. */
import { diaCivil, fuso, instante } from "@app/base/tempo";
import type { Visao } from "@app/sync/motor";
import type { Comando } from "@app/sync/protocolo";
import { describe, expect, test } from "vitest";
import { excluirComando } from "../lib/edicao.ts";
import {
  AgendaForaDaCopia,
  comandoParaAFila,
  comandoParaOServico,
  leituraDaAgendaDoMotor,
  mesDaAgenda,
  mudancasDaAgendaPresas,
  semanaDaAgenda,
} from "../local.ts";

const EVENTO = "01990000-0000-7000-8000-000000000001";
const RESERVA = "01990000-0000-7000-8000-000000000002";
const TAREFA = "01990000-0000-7000-8000-000000000003";
const DO_GOOGLE = "01990000-0000-7000-8000-000000000004";
const CONTA = "01990000-0000-7000-8000-000000000005";
const agora = instante("2026-03-16T14:00:00.000Z");
const zona = fuso("America/Sao_Paulo");
const COPIADO = "2026-03-16T13:00:00.000Z";
const contexto = { agora, fuso: zona, copiadoEm: COPIADO };

const horario = (date: string, time: string) => ({
  date: diaCivil(date),
  time,
  time_zone: zona,
  duration_minutes: 60,
});

function registro(type: string, entity_id: string, fields: Visao["registros"][number]["fields"]) {
  return {
    type,
    entity_id,
    version: 3,
    fields,
    epoca: null,
    apos: null,
    situacao: "em_dia" as const,
  };
}

const quando = {
  schedule: horario("2026-03-17", "09:00"),
  recurrence: { frequency: "daily" as const, until: null },
};

const visao = (pendencias: Visao["pendencias"] = []): Visao => ({
  registros: [
    registro("evento", EVENTO, {
      title: "Revisão",
      category: "work",
      location: "",
      description: "",
      quando: JSON.stringify(quando),
      exceptions_version: 3,
      excluido: false,
    }),
    registro("tarefa", TAREFA, { title: "Reservar leitura", status: "open" }),
    registro("reserva", RESERVA, {
      task_id: TAREFA,
      quando: JSON.stringify(horario("2026-03-16", "15:00")),
      excluido: false,
    }),
    registro("evento_google", DO_GOOGLE, {
      connection_id: CONTA,
      connection_label: "conta@exemplo.invalid",
      calendar_id: "01990000-0000-7000-8000-000000000006",
      external_id: "e1",
      title: "Reunião externa",
      cancelled: false,
      attendees: "[]",
      attendees_incomplete: false,
      recurrence: "[]",
      start_at: "2026-03-18T13:00:00.000Z",
      end_at: "2026-03-18T14:00:00.000Z",
      event_changed_at: COPIADO,
    }),
  ],
  pendencias,
});

describe("a semana na cópia", () => {
  test("abre com os eventos próprios, a reserva e o Google, com o horário da cópia", async () => {
    const semana = await semanaDaAgenda(leituraDaAgendaDoMotor(visao()), {}, contexto);
    const titulos = semana.occurrences.map((item) => ("busy" in item ? "" : item.title));
    expect(titulos.slice(0, 3)).toEqual(["Reservar leitura", "Revisão", "Revisão"]);
    expect(titulos).toContain("Reunião externa");
    expect(semana).toMatchObject({
      google: { accounts: [{ id: CONTA, updated_at: COPIADO }] },
    });
  });

  test("fora da janela de 30 dias atrás a 90 à frente, pede internet", async () => {
    const leitura = leituraDaAgendaDoMotor(visao());
    for (const date of ["2026-02-09", "2026-06-22"]) {
      await expect(semanaDaAgenda(leitura, { date }, contexto)).rejects.toThrow(AgendaForaDaCopia);
    }
    for (const date of ["2026-02-16", "2026-06-08"]) {
      await expect(semanaDaAgenda(leitura, { date }, contexto)).resolves.toBeDefined();
    }
  });
});

describe("o mês na cópia", () => {
  const leitura = leituraDaAgendaDoMotor(visao());

  test("entrega as semanas inteiras do mês e o dia de hoje", async () => {
    const lido = await mesDaAgenda(leitura, { date: "2026-03-20" }, contexto, true);
    expect(lido).toMatchObject({
      today: "2026-03-16",
      mes: { starts_on: "2026-02-23", ends_before: "2026-04-06", limited: false },
      hoje: { starts_on: "2026-03-16", ends_before: "2026-03-17" },
    });
    // A diária começa no dia 17 e vai até o fim da grade, com a reserva e o Google.
    expect(lido.mes?.occurrences).toHaveLength(22);
    expect(lido.hoje.occurrences).toMatchObject([{ title: "Reservar leitura" }]);
  });

  test("cobre só as semanas que a cópia guarda, nas duas pontas", async () => {
    expect((await mesDaAgenda(leitura, { date: "2026-02-01" }, contexto)).mes).toMatchObject({
      starts_on: "2026-02-16",
      ends_before: "2026-03-02",
    });
    expect((await mesDaAgenda(leitura, { date: "2026-06-01" }, contexto)).mes).toMatchObject({
      starts_on: "2026-06-01",
      ends_before: "2026-06-15",
    });
  });

  test("fora da cópia o mês fica ausente, não vazio, e hoje continua", async () => {
    for (const date of ["2025-12-01", "2026-09-01"]) {
      const lido = await mesDaAgenda(leitura, { date }, contexto);
      expect(lido.mes).toBeUndefined();
      expect(lido.hoje.occurrences).toHaveLength(1);
    }
  });

  test("com o serviço ao alcance, o mês cortado é recusado", async () => {
    for (const date of ["2026-02-01", "2026-09-01"]) {
      await expect(mesDaAgenda(leitura, { date }, contexto, true)).rejects.toThrow(
        AgendaForaDaCopia,
      );
    }
  });
});

/** O que o motor guarda: só o que mudou, com o valor visto na cópia. */
function naFila(local: NonNullable<ReturnType<typeof comandoParaAFila>>): Comando {
  const changes = Object.fromEntries(
    Object.entries(local.changes).flatMap(([campo, next]) => {
      const seen = local.visto?.fields[campo] ?? null;
      return local.visto && seen === next ? [] : [[campo, { ...(local.visto && { seen }), next }]];
    }),
  );
  return { command: local.command, entity_id: local.entityId, changes } as unknown as Comando;
}

const ida = (comando: Parameters<typeof comandoParaAFila>[0]) => {
  const local = comandoParaAFila(comando, visao());
  if (!local) throw new Error("O comando não entrou na fila.");
  return comandoParaOServico(naFila(local)).changes;
};

describe("os comandos na fila", () => {
  test("a reserva criada sem rede chega ao serviço como a tela a mandou", () => {
    const changes = {
      task_id: { next: TAREFA },
      quando: { next: horario("2026-03-19", "10:00") },
    };
    expect(ida({ command: "criarReserva", entity_id: EVENTO.replace(/1$/, "9"), changes })).toEqual(
      changes,
    );
  });

  test("tirar um dia da série leva a condição junto e volta à forma do serviço", () => {
    const definition = { ...quando, title: "Revisão", category: "work" as const, exceptions: [] };
    const { comando } = excluirComando(
      { event_id: EVENTO, original_date: diaCivil("2026-03-18") } as never,
      3,
      { id: EVENTO, version: 3, exceptions_version: 3, definition } as never,
      "one",
    );
    expect(ida(comando)).toEqual({
      ...comando.changes,
      quando: expect.anything(),
    });
  });

  test("excluir sem rede pede a versão vista ao serviço, sem repetir um número velho", () => {
    const changes = { delete_version: { seen: 3, next: null } };
    expect(ida({ command: "excluirEvento", entity_id: EVENTO, changes })).toEqual({
      excluido: { seen: false, next: true },
    });
  });

  test("o compromisso do Google não se muda sem rede", () => {
    const comando = { command: "alterarPreferenciaGoogle", entity_id: CONTA, changes: {} };
    expect(comandoParaAFila(comando, visao())).toBeNull();
  });

  test("a mudança recusada aparece com o nome do compromisso e sem reenvio de conflito", () => {
    const presas = mudancasDaAgendaPresas(
      visao([
        {
          operationId: "01990000-0000-7000-8000-000000000007",
          entityId: EVENTO,
          command: "editarEvento",
          estado: "conflito",
          criadaEm: agora,
          changes: {},
          recibo: null,
          recusa: null,
          atual: null,
        },
      ]),
    );
    expect(presas).toMatchObject([
      { descricao: "Alteração do evento: Revisão", podeTentar: false, tipo: "evento" },
    ]);
  });
});
