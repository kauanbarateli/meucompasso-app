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
