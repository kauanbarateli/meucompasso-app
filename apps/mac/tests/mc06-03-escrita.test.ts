import { identificador } from "@app/base/identificadores";
import { fuso, instante } from "@app/base/tempo";
import type { Tarefa } from "@app/tarefas/dominio";
import { afterEach, expect, test, vi } from "vitest";
import { ligarTarefasAoMotor } from "../pacote/tarefas-do-motor.ts";

const d = vi.hoisted(() => ({ abrir: vi.fn() }));
vi.mock("../pacote/sincronizacao.ts", () => ({ criarSincronizacaoDoMac: d.abrir }));
vi.mock("../pacote/envio.ts", () => ({
  criarEnvioNaTela: () => ({ atualizar: async () => {}, encerrar() {} }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const id = identificador("01990000-0000-7000-8000-000000000001");
const tarefa: Tarefa = {
  id,
  version: 1,
  title: "Original",
  description: "",
  due_on: null,
  due_time: null,
  status: "open",
};
function abrir(position?: string) {
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("document", {
    hidden: false,
    hasFocus: () => true,
    addEventListener() {},
    removeEventListener() {},
  });
  let fields = {
    title: "Original",
    description: "",
    due_on: null,
    due_time: null,
    status: "open",
    ...(position && { position }),
  };
  const registrar = vi.fn(async ({ changes }: { changes: typeof fields }) => {
    fields = { ...fields, ...changes };
    return { entityId: id, operationId: "01990000-0000-7000-8000-000000000002" };
  });
  const desfazer = vi.fn(async () => {});
  d.abrir.mockReturnValue({
    lerMetadado: async () => null,
    gravarMetadado: async () => {},
    visao: async () => ({
      registros: [
        {
          entity_id: id,
          type: "habito",
          version: 1,
          fields: { name: "Hábito" },
          situacao: "em_dia",
          epoca: "1",
          apos: null,
        },
        {
          entity_id: id,
          type: "tarefa",
          version: 1,
          fields,
          situacao: "em_dia",
          epoca: "1",
          apos: null,
        },
      ],
      pendencias: [],
    }),
    registrar,
    desfazer,
    temLeituraConferida: async () => true,
    fuso: () => fuso("America/Fortaleza"),
    segundoPlano() {},
    encerrar() {},
  });
  const parametros = [
    {},
    { conta: "conta-a" },
    { ids: { novo: () => id }, relogio: { agora: () => instante("2026-03-16T14:00:00.000Z") } },
    () => true,
    () => true,
    () => null,
  ] as unknown as Parameters<typeof ligarTarefasAoMotor>;
  return { ligacao: ligarTarefasAoMotor(...parametros), registrar, desfazer };
}

test("a edição local usa o que a tela mostrou e devolve a tarefa da fila", async () => {
  const { ligacao, registrar } = abrir();
  if (!ligacao.escrita.alterarLocal) throw new Error("Falta a porta local.");
  const resultado = await ligacao.escrita.alterarLocal(tarefa, "editarTarefa", {
    title: "Editada",
  });
  expect(registrar).toHaveBeenCalledWith(
    expect.objectContaining({
      command: "editarTarefa",
      entityId: id,
      changes: { title: "Editada" },
      visto: expect.objectContaining({ fields: expect.objectContaining({ title: "Original" }) }),
    }),
  );
  expect(resultado.tarefa).toMatchObject({ id, title: "Editada" });
  ligacao.encerrar();
});

test("uma tela antiga não substitui a cópia nem enfileira exclusão", async () => {
  const { ligacao, registrar } = abrir();
  if (!ligacao.escrita.alterarLocal) throw new Error("Falta a porta local.");
  await expect(
    ligacao.escrita.alterarLocal({ ...tarefa, title: "Texto antigo" }, "excluirTarefa", {}),
  ).rejects.toMatchObject({ codigo: "copia_mudou" });
  expect(registrar).not.toHaveBeenCalled();
  ligacao.encerrar();
});

test("o detalhe sem posição ainda edita uma tarefa que tem posição no Quadro", async () => {
  const { ligacao, registrar } = abrir("40000000000000000000000000000000");
  if (!ligacao.escrita.alterarLocal) throw new Error("Falta a porta local.");
  const resultado = await ligacao.escrita.alterarLocal(tarefa, "editarTarefa", {
    title: "Editada",
  });
  expect(registrar).toHaveBeenCalledOnce();
  expect(resultado.tarefa).toMatchObject({
    title: "Editada",
    position: "40000000000000000000000000000000",
  });
  ligacao.encerrar();
});
