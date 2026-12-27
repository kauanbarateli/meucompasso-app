import { fuso, instante } from "@app/base/tempo";
import { expect, test, vi } from "vitest";
import { ligarTarefasAoMotor } from "../pacote/tarefas-do-motor.ts";

const id = "01990000-0000-7000-8000-000000000001";
const copia = vi.hoisted(() => ({ abrir: vi.fn() }));
vi.mock("../pacote/sincronizacao.ts", () => ({ criarSincronizacaoDoMac: copia.abrir }));

test("a primeira leitura após reabrir mostra a tarefa pendente antes do serviço", async () => {
  let abrir!: () => void;
  const pronta = new Promise<void>((resolve) => {
    abrir = resolve;
  });
  const visao = {
    registros: [
      {
        entity_id: id,
        type: "tarefa",
        version: 0,
        fields: { title: "Pendente", description: "", due_on: null },
        situacao: "pendente",
      },
    ],
    pendencias: [],
  };
  copia.abrir.mockReturnValue({
    visao: async () => {
      await pronta;
      return visao;
    },
    temLeituraConferida: async () => true,
    fuso: () => fuso("America/Fortaleza"),
    segundoPlano: () => {},
    encerrar: () => {},
  });
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("document", {
    hidden: false,
    hasFocus: () => true,
    addEventListener() {},
    removeEventListener() {},
  });
  const consultar = vi.fn().mockResolvedValue({ tarefas: [] });
  const parametros = [
    {},
    { conta: "conta-a", consultar },
    { ids: { novo: () => id }, relogio: { agora: () => instante("2026-03-16T14:00:00.000Z") } },
    () => true,
    () => false,
    () => null,
  ] as unknown as Parameters<typeof ligarTarefasAoMotor>;
  const ligacao = ligarTarefasAoMotor(...parametros);
  const leitura = ligacao.dados.consultar("listaDeTarefas");
  abrir();
  await expect(leitura).resolves.toMatchObject({ tarefas: [{ id, title: "Pendente" }] });
  expect(consultar).not.toHaveBeenCalled();
  ligacao.encerrar();
  vi.unstubAllGlobals();
});

test("sem rede conserva o catálogo de origens da conta para avisar que precisam de internet", async () => {
  copia.abrir.mockReturnValue({
    visao: async () => ({ registros: [], pendencias: [] }),
    temLeituraConferida: async () => true,
    fuso: () => fuso("America/Fortaleza"),
    segundoPlano: () => {},
    encerrar: () => {},
  });
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("document", {
    hidden: false,
    hasFocus: () => true,
    addEventListener() {},
    removeEventListener() {},
  });
  const getItem = vi.fn().mockReturnValue(JSON.stringify([{ id: "clickup", name: "ClickUp" }]));
  vi.stubGlobal("localStorage", { getItem, setItem: vi.fn() });
  const consultar = vi.fn();
  const parametros = [
    {},
    { conta: "conta-a", consultar },
    { ids: { novo: () => id }, relogio: { agora: () => instante("2026-03-16T14:00:00.000Z") } },
    () => true,
    () => true,
    () => null,
  ] as unknown as Parameters<typeof ligarTarefasAoMotor>;
  const ligacao = ligarTarefasAoMotor(...parametros);
  await expect(ligacao.dados.consultar("listaDeTarefas")).resolves.toMatchObject({
    tarefas: [],
    sources: [{ id: "clickup", name: "ClickUp" }],
  });
  expect(getItem).toHaveBeenCalledWith("tarefas.origens.conta-a");
  expect(consultar).not.toHaveBeenCalled();
  ligacao.encerrar();
  vi.unstubAllGlobals();
});

test("com fila pendente, mostra a cópia pessoal primeiro e depois inclui a origem autorizada", async () => {
  const visao = {
    registros: [
      {
        entity_id: id,
        type: "tarefa",
        version: 0,
        fields: { title: "Pendente", description: "", due_on: null },
        situacao: "pendente",
      },
    ],
    pendencias: [],
  };
  copia.abrir.mockReturnValue({
    visao: async () => visao,
    temLeituraConferida: async () => true,
    fuso: () => fuso("America/Fortaleza"),
    segundoPlano: () => {},
    encerrar: () => {},
  });
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("document", {
    hidden: false,
    hasFocus: () => true,
    addEventListener() {},
    removeEventListener() {},
  });
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });
  const externa = {
    id: "01990000-0000-7000-8000-000000000002",
    version: 1,
    title: "Externa",
    description: "",
    due_on: null,
    status: "open",
    source: { id: "clickup", name: "ClickUp", original_status: "Aberta" },
  };
  const consultar = vi
    .fn()
    .mockResolvedValue({ tarefas: [externa], sources: [{ id: "clickup", name: "ClickUp" }] });
  const parametros = [
    {},
    { conta: "conta-a", consultar },
    { ids: { novo: () => id }, relogio: { agora: () => instante("2026-03-16T14:00:00.000Z") } },
    () => true,
    () => false,
    () => null,
  ] as unknown as Parameters<typeof ligarTarefasAoMotor>;
  const ligacao = ligarTarefasAoMotor(...parametros);
  await expect(ligacao.dados.consultar("listaDeTarefas")).resolves.toMatchObject({
    tarefas: [{ id, title: "Pendente" }],
  });
  await vi.waitFor(() => expect(consultar).toHaveBeenCalledOnce());
  await vi.waitFor(async () =>
    expect(await ligacao.dados.consultar("listaDeTarefas")).toMatchObject({
      tarefas: [
        expect.objectContaining({ id, title: "Pendente" }),
        expect.objectContaining({ id: externa.id, title: "Externa" }),
      ],
    }),
  );
  ligacao.encerrar();
  vi.unstubAllGlobals();
});
