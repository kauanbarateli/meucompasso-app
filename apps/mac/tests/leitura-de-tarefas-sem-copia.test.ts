import { fuso, instante } from "@app/base/tempo";
import { FalhaDeDados } from "@app/cliente/dados";
import { afterEach, expect, test, vi } from "vitest";
import { ligarTarefasAoMotor } from "../pacote/tarefas-do-motor.ts";

const copia = vi.hoisted(() => ({ abrir: vi.fn() }));
vi.mock("../pacote/sincronizacao.ts", () => ({ criarSincronizacaoDoMac: copia.abrir }));
vi.mock("../pacote/envio.ts", () => ({
  criarEnvioNaTela: () => ({ atualizar: async () => {}, encerrou: () => {}, encerrar: () => {} }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function abrir(comCopia: boolean, tipo: string, semRede: boolean) {
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("document", {
    hidden: false,
    hasFocus: () => true,
    addEventListener() {},
    removeEventListener() {},
  });
  copia.abrir.mockReturnValue({
    lerMetadado: async () => null,
    gravarMetadado: async () => {},
    visao: async () => ({
      registros: [
        {
          entity_id: "01990000-0000-7000-8000-000000000001",
          type: tipo,
          version: 0,
          fields: { title: "Item pendente" },
          situacao: "aguardando_envio",
        },
      ],
      pendencias: [],
    }),
    temLeituraConferida: async () => comCopia,
    fuso: () => fuso("America/Fortaleza"),
    segundoPlano: () => {},
    encerrar: () => {},
  });
  const consultar = vi.fn().mockImplementation(async () => {
    if (semRede) throw new FalhaDeDados("sem_internet", "Sem internet.");
    return { tarefas: [{ title: "Tarefa do serviço" }] };
  });
  const parametros = [
    {},
    { conta: "conta-a", consultar },
    {
      ids: { novo: () => "01990000-0000-7000-8000-000000000002" },
      relogio: { agora: () => instante("2026-03-16T14:00:00.000Z") },
    },
    () => true,
    () => semRede,
    () => null,
  ] as unknown as Parameters<typeof ligarTarefasAoMotor>;
  return { ligacao: ligarTarefasAoMotor(...parametros), consultar };
}

test.each(["captura", "habito"])(
  "%s pendente sem cópia de tarefas não vira lista vazia",
  async (tipo) => {
    const { ligacao } = abrir(false, tipo, true);
    await expect(ligacao.dados.consultar("listaDeTarefas")).rejects.toMatchObject({
      codigo: "sem_internet",
    });
    ligacao.encerrar();
  },
);

test("outro módulo pendente não troca a leitura do serviço pela cópia", async () => {
  const { ligacao, consultar } = abrir(true, "captura", false);
  await expect(ligacao.dados.consultar("listaDeTarefas")).resolves.toEqual({
    tarefas: [{ title: "Tarefa do serviço" }],
  });
  expect(consultar).toHaveBeenCalledOnce();
  ligacao.encerrar();
});

test("cópia de tarefas conferida pode estar vazia", async () => {
  const { ligacao } = abrir(true, "captura", true);
  await expect(ligacao.dados.consultar("listaDeTarefas")).resolves.toEqual({ tarefas: [] });
  ligacao.encerrar();
});
