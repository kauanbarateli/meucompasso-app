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

function abrir(
  comCopia: boolean,
  tipo: string,
  semRede: boolean,
  lida?: object,
  comClickUp = false,
) {
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("document", {
    hidden: false,
    hasFocus: () => true,
    addEventListener() {},
    removeEventListener() {},
  });
  copia.abrir.mockReturnValue({
    lerMetadado: async (chave: string) => (chave === "tarefas_do_clickup" ? comClickUp : null),
    gravarMetadado: async () => {},
    visao: async () =>
      lida ?? {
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
      },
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

test("a cópia passa a saber do ClickUp pela leitura do serviço, e esquece com a lista inteira", async () => {
  const { ligacao, consultar } = abrir(true, "captura", false);
  await expect(ligacao.foraDaCopia()).resolves.toEqual([]);

  consultar.mockResolvedValue({ tarefas: [{ title: "De fora", externa: true }] });
  await ligacao.dados.consultar("detalheDoProjeto", { id: "projeto" });
  await expect(ligacao.foraDaCopia()).resolves.toEqual(["clickup"]);

  // Uma leitura com filtro não prova que não há mais nenhuma.
  consultar.mockResolvedValue({ tarefas: [] });
  await ligacao.dados.consultar("listaDeTarefas", { status: "open" });
  await expect(ligacao.foraDaCopia()).resolves.toEqual(["clickup"]);
  await ligacao.dados.consultar("listaDeTarefas");
  await expect(ligacao.foraDaCopia()).resolves.toEqual([]);
  ligacao.encerrar();
});

/** Concluída neste Mac no dia do prazo, há `dias`, e ainda por enviar. */
function concluidaHa(dias: number) {
  const id = "01990000-0000-7000-8000-000000000003";
  const quando = new Date(Date.parse("2026-03-16T14:00:00.000Z") - dias * 24 * 60 * 60 * 1000);
  return {
    registros: [
      {
        entity_id: id,
        type: "tarefa",
        version: 1,
        fields: { title: "Antiga", status: "done", due_on: quando.toISOString().slice(0, 10) },
        situacao: "aguardando_envio",
      },
    ],
    pendencias: [
      {
        entityId: id,
        type: "tarefa",
        command: "concluirTarefa",
        estado: "pendente",
        criadaEm: quando.toISOString(),
        changes: { status: { seen: "open", next: "done" } },
      },
    ],
  };
}

test.each([
  [61, ["Antiga"]],
  // Parada há pouco vale a regra de sempre: a atrasada concluída sai quando o dia vira.
  [5, []],
])("sem rede, a conclusão por enviar há %i dias no Painel: %j", async (dias, titulos) => {
  const { ligacao } = abrir(true, "tarefa", true, concluidaHa(dias));

  const painel = (await ligacao.dados.consultar("tarefasDeHoje")) as {
    tarefas: { title: string }[];
  };
  expect(painel.tarefas.map(({ title }) => title)).toEqual(titulos);
  await expect(ligacao.dados.consultar("listaDeTarefas")).resolves.toMatchObject({
    tarefas: [{ title: "Antiga" }],
  });
  ligacao.encerrar();
});

test.each([
  ["sem rede, com ClickUp na conta", true, true, ["clickup"]],
  ["sem rede, sem ClickUp na conta", true, false, undefined],
  // Com rede, as de fora chegam logo depois: avisar agora piscaria a cada mudança.
  ["com rede e mudança por sair", false, true, undefined],
])("a Lista lida só da cópia, %s", async (_caso, semRede, comClickUp, faltas) => {
  const { ligacao } = abrir(true, "tarefa", semRede, undefined, comClickUp);

  const lista = (await ligacao.dados.consultar("listaDeTarefas")) as { indisponiveis?: string[] };
  expect(lista.indisponiveis).toEqual(faltas);
  ligacao.encerrar();
});
