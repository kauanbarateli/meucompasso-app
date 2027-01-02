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
    lerMetadado: async () => null,
    gravarMetadado: async () => {},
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

test("sem rede lê as origens da cópia cifrada e apaga a chave antiga do navegador", async () => {
  const lerMetadado = vi.fn().mockResolvedValue([{ id: "clickup", name: "ClickUp" }]);
  copia.abrir.mockReturnValue({
    lerMetadado,
    gravarMetadado: async () => {},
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
  const removeItem = vi.fn();
  const getItem = vi.fn();
  const setItem = vi.fn();
  vi.stubGlobal("localStorage", { getItem, setItem, removeItem });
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
  expect(lerMetadado).toHaveBeenCalledWith("origens_tarefas");
  expect(removeItem).toHaveBeenCalledWith("tarefas.origens.conta-a");
  expect(getItem).not.toHaveBeenCalled();
  expect(setItem).not.toHaveBeenCalled();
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
    lerMetadado: async () => null,
    gravarMetadado: async () => {},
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

test("metadados das origens permanecem na cópia da conta que os criou", async () => {
  const copias = new Map<string, unknown>([["conta-a", [{ id: "origem-a", name: "Origem A" }]]]);
  copia.abrir.mockImplementation((_canal: unknown, base: { conta: string }) => ({
    lerMetadado: async () => copias.get(base.conta) ?? null,
    gravarMetadado: async (_chave: string, valor: unknown) => copias.set(base.conta, valor),
    visao: async () => ({ registros: [], pendencias: [] }),
    temLeituraConferida: async () => true,
    fuso: () => fuso("America/Fortaleza"),
    segundoPlano: () => {},
    encerrar: () => {},
  }));
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("document", {
    hidden: false,
    hasFocus: () => true,
    addEventListener() {},
    removeEventListener() {},
  });
  const removeItem = vi.fn();
  vi.stubGlobal("localStorage", { removeItem });
  const abrir = (conta: string) => {
    const parametros = [
      {},
      { conta, consultar: vi.fn() },
      { ids: { novo: () => id }, relogio: { agora: () => instante("2026-03-16T14:00:00.000Z") } },
      () => true,
      () => true,
      () => null,
    ] as unknown as Parameters<typeof ligarTarefasAoMotor>;
    return ligarTarefasAoMotor(...parametros);
  };
  const a = abrir("conta-a");
  await expect(a.dados.consultar("listaDeTarefas")).resolves.toMatchObject({
    sources: [{ id: "origem-a" }],
  });
  a.encerrar();
  const b = abrir("conta-b");
  const lista = await b.dados.consultar("listaDeTarefas");
  expect(lista).not.toHaveProperty(
    "sources",
    expect.arrayContaining([expect.objectContaining({ id: "origem-a" })]),
  );
  b.encerrar();
  const novamente = abrir("conta-a");
  await expect(novamente.dados.consultar("listaDeTarefas")).resolves.toMatchObject({
    sources: [{ id: "origem-a" }],
  });
  novamente.encerrar();
  expect(removeItem).toHaveBeenCalledWith("tarefas.origens.conta-a");
  expect(removeItem).toHaveBeenCalledWith("tarefas.origens.conta-b");
  vi.unstubAllGlobals();
});
