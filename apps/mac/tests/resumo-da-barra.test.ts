import { fuso, instante } from "@app/base/tempo";
import type { Visao } from "@app/sync/motor";
import { afterEach, expect, it, vi } from "vitest";
import { resumoDaBarra, tituloProprioDoWidget } from "../pacote/resumo-da-barra.ts";

const agora = instante("2026-03-16T14:00:00.000Z");
const regiao = fuso("America/Sao_Paulo");
const visao: Visao = {
  registros: [
    {
      type: "tarefa",
      entity_id: "01990000-0000-7000-8000-000000000001",
      version: 1,
      fields: { title: "Uma", description: "", due_on: "2026-03-16", status: "open" },
      epoca: "a",
      apos: null,
      situacao: "em_dia",
    },
    {
      type: "tarefa",
      entity_id: "01990000-0000-7000-8000-000000000002",
      version: 1,
      fields: {
        title: "Duas",
        description: "",
        due_on: "2026-03-16",
        status: "done",
        completed_at: agora,
      },
      epoca: "a",
      apos: null,
      situacao: "em_dia",
    },
  ],
  pendencias: [],
};
const agenda = {
  starts_on: "2026-03-16",
  ends_before: "2026-03-23",
  today: "2026-03-16",
  time_zone: regiao,
  occurrences: [
    {
      event_id: "01990000-0000-7000-8000-000000000003",
      original_date: "2026-03-16",
      title: "Título sintético",
      category: "personal",
      starts_at: "2026-03-16T15:00:00.000Z",
      ends_at: "2026-03-16T16:00:00.000Z",
      schedule: { date: "2026-03-16", time_zone: regiao, time: "12:00", duration_minutes: 60 },
    },
  ],
};

const motorSobre = (copia: Visao) => ({
  visao: async () => copia,
  fuso: () => regiao,
  temLeituraConferida: async () => true,
  ultimaLeitura: async () => "2026-03-16T13:00:00.000Z",
});

function montar(titulo: boolean, permitido: () => boolean = () => true) {
  const postMessage = vi.fn(async (mensagem: unknown) =>
    typeof mensagem === "object" &&
    mensagem !== null &&
    "type" in mensagem &&
    mensagem.type === "alertas"
      ? { contract: "ponte-mac/v1", ok: true, data: { titulo } }
      : { contract: "ponte-mac/v1", ok: true, data: null },
  );
  const barra = resumoDaBarra({
    conta: "conta-a",
    motor: motorSobre(visao),
    relogio: { agora: () => agora },
    canal: { postMessage },
    permitido,
    semRede: () => false,
    consultarAgenda: async () => agenda,
  });
  return { barra, postMessage };
}
afterEach(() => vi.useRealTimers());

it.each([false, true])(
  "envia a visão da fila e só mostra o título quando permitido: %s",
  async (titulo) => {
    vi.useFakeTimers();
    const { barra, postMessage } = montar(titulo);
    await barra.atualizar();
    expect(postMessage).toHaveBeenCalledWith({
      contract: "ponte-mac/v1",
      type: "resumoDaBarra",
      account: "conta-a",
      open: 1,
      completed: 1,
      next: { start: "12:00", title: titulo ? "Título sintético" : null },
      own_title: null,
      copy_next: false,
      tasks: [{ id: "01990000-0000-7000-8000-000000000001", title: "Uma" }],
    });
    barra.encerrar();
  },
);

it("não envia um resumo depois de a conta ter sido bloqueada", async () => {
  vi.useFakeTimers();
  let aceita = true;
  const { barra, postMessage } = montar(false, () => aceita);
  aceita = false;
  await barra.atualizar();
  expect(postMessage).not.toHaveBeenCalled();
  barra.encerrar();
});

it("mostra falta de internet no lugar do próximo compromisso", async () => {
  vi.useFakeTimers();
  const { FalhaDeDados } = await import("@app/cliente/dados");
  const postMessage = vi.fn(async () => ({
    contract: "ponte-mac/v1",
    ok: true,
    data: { titulo: false },
  }));
  const barra = resumoDaBarra({
    conta: "conta-a",
    motor: motorSobre(visao),
    relogio: { agora: () => agora },
    canal: { postMessage },
    permitido: () => true,
    semRede: () => true,
    consultarAgenda: async () => {
      throw new FalhaDeDados("sem_internet", "Sem internet");
    },
  });
  await barra.atualizar();
  expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ next: "sem_internet" }));
  barra.encerrar();
});

const copiaComCompromisso: Visao = {
  ...visao,
  registros: [
    ...visao.registros,
    {
      type: "evento",
      entity_id: "01990000-0000-7000-8000-000000000003",
      version: 1,
      fields: {
        title: "Título sintético",
        category: "personal",
        location: "",
        description: "",
        quando: JSON.stringify({
          schedule: {
            date: "2026-03-16",
            time: "12:00",
            time_zone: regiao,
            duration_minutes: 60,
          },
          recurrence: null,
        }),
        exceptions_version: 1,
        excluido: false,
      },
      epoca: "a",
      apos: null,
      situacao: "em_dia",
    },
  ],
};

it.each([
  [true, { start: "12:00", title: null, copied: "10:00" }],
  [false, { start: "12:00", title: null }],
])("o próximo compromisso sai da cópia; sem rede (%s), com a hora dela", async (fora, next) => {
  vi.useFakeTimers();
  const postMessage = vi.fn(async () => ({
    contract: "ponte-mac/v1",
    ok: true,
    data: { titulo: false },
  }));
  const consultarAgenda = vi.fn(async () => agenda);
  const barra = resumoDaBarra({
    conta: "conta-a",
    motor: motorSobre(copiaComCompromisso),
    relogio: { agora: () => agora },
    canal: { postMessage },
    permitido: () => true,
    semRede: () => fora,
    consultarAgenda,
  });
  await barra.atualizar();
  expect(postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ next, own_title: "Título sintético", copy_next: true }),
  );
  expect(consultarAgenda).not.toHaveBeenCalled();
  barra.encerrar();
});

it("só leva título de evento próprio confirmado na cópia ao widget", () => {
  const id = "01990000-0000-7000-8000-000000000003";
  const proprios = new Set([id]);
  expect(
    tituloProprioDoWidget(true, { event_id: id, title: "Reunião externa", external: {} }, proprios),
  ).toBeNull();
  expect(tituloProprioDoWidget(true, { event_id: id, title: "Sem prova" }, new Set())).toBeNull();
  expect(
    tituloProprioDoWidget(false, { event_id: id, title: "Compromisso próprio" }, proprios),
  ).toBeNull();
  expect(
    tituloProprioDoWidget(true, { event_id: id, title: "Compromisso próprio" }, proprios),
  ).toBe("Compromisso próprio");
});
