import { fuso, instante } from "@app/base/tempo";
import type { Visao } from "@app/sync/motor";
import { afterEach, expect, it, vi } from "vitest";
import { resumoDaBarra } from "../pacote/resumo-da-barra.ts";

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
    motor: { visao: async () => visao, fuso: () => regiao, temLeituraConferida: async () => true },
    relogio: { agora: () => agora },
    canal: { postMessage },
    permitido,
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
    motor: { visao: async () => visao, fuso: () => regiao, temLeituraConferida: async () => true },
    relogio: { agora: () => agora },
    canal: { postMessage },
    permitido: () => true,
    consultarAgenda: async () => {
      throw new FalhaDeDados("sem_internet", "Sem internet");
    },
  });
  await barra.atualizar();
  expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ next: "sem_internet" }));
  barra.encerrar();
});
