/** De onde o Mac lê Projetos: a cópia sem rede ou com tarefa a caminho; o serviço no resto. */
import { instante } from "@app/base/tempo";
import type { PortaDeDados } from "@app/cliente/dados";
import { expect, it } from "vitest";
import type { Visao } from "../../../packages/sync/motor.ts";
import { ligarProjetosAoMotor } from "../pacote/projetos-do-motor.ts";

const PROJETO = "01990000-0000-7000-8000-000000000001";
const TAREFA = "01990000-0000-7000-8000-000000000002";
const DO_SERVICO = { origem: "serviço" };

function montar(fora: readonly string[] = []) {
  let situacao: Visao["registros"][number]["situacao"] = "em_dia";
  let semRede = false;
  const registro = (
    type: string,
    entity_id: string,
    fields: Record<string, string | boolean | null>,
  ) => ({
    type,
    entity_id,
    version: 1,
    fields,
    epoca: null,
    apos: null,
    situacao: "em_dia" as Visao["registros"][number]["situacao"],
  });
  const visao = async (): Promise<Visao> => ({
    registros: [
      registro("projeto", PROJETO, {
        name: "Aurora",
        archived: false,
        created_at: "2026-03-16T14:00:00.000000Z",
      }),
      registro("projeto_da_tarefa", TAREFA, { project: PROJETO }),
      {
        ...registro("tarefa", TAREFA, {
          title: "Etapa",
          description: "",
          status: "done",
          due_on: null,
          completed_at: "2026-03-16T14:00:00.000Z",
        }),
        situacao,
      },
    ],
    pendencias: [],
  });
  const base: PortaDeDados = {
    conta: "conta-sintetica",
    consultar: async () => {
      if (semRede) throw new Error("sem rede");
      return DO_SERVICO;
    },
    enviar: async () => {
      throw new Error("não se envia daqui");
    },
  };
  const porta = ligarProjetosAoMotor(
    base,
    { visao, fuso: () => "America/Sao_Paulo" } as never,
    { agora: () => instante("2026-03-17T12:00:00.000Z") },
    () => true,
    () => semRede,
    async () => fora,
  );
  return {
    porta,
    mudar(nova: typeof situacao, rede = true) {
      situacao = nova;
      semRede = !rede;
    },
  };
}

const CONTADO = {
  projetos: [{ id: PROJETO, progresso: { concluidas: 1, contam: 1, porcentagem: 100 } }],
};

it("a conta só muda de fonte quando há tarefa a caminho ou falta rede", async () => {
  const { porta, mudar } = montar();

  expect(await porta.consultar("projetos")).toBe(DO_SERVICO);
  mudar("salvo_neste_aparelho", false);
  expect(await porta.consultar("projetos")).toMatchObject(CONTADO);
  // Voltou a rede e a mudança ainda não chegou à cópia: o progresso não anda para trás.
  mudar("recebido");
  expect(await porta.consultar("projetos")).toMatchObject(CONTADO);
  mudar("em_dia");
  expect(await porta.consultar("projetos")).toBe(DO_SERVICO);
  // O recusado espera a pessoa, e quem conta é o serviço.
  mudar("em_conflito");
  expect(await porta.consultar("projetos")).toBe(DO_SERVICO);
});

it("sem rede, o que a cópia não tem responde como o serviço: não encontrado", async () => {
  const { porta, mudar } = montar();
  mudar("em_dia", false);

  await expect(porta.consultar("detalheDoProjeto", { id: TAREFA })).rejects.toMatchObject({
    codigo: "nao_encontrado",
  });
});

it("sem rede, o projeto diz que as tarefas do ClickUp faltam", async () => {
  const { porta, mudar } = montar(["clickup"]);
  mudar("em_dia", false);

  for (const lido of [
    porta.consultar("projetos"),
    porta.consultar("detalheDoProjeto", { id: PROJETO }),
  ])
    expect(await lido).toMatchObject({ indisponiveis: ["clickup"] });
  // Onde não há tarefas a resposta fica como era.
  expect(await porta.consultar("projetosDasTarefas")).not.toHaveProperty("indisponiveis");
  // Com o serviço respondendo, quem diz o que faltou é ele.
  mudar("em_dia");
  expect(await porta.consultar("projetos")).toBe(DO_SERVICO);
});

it("sem ClickUp na conta, a cópia não fala em origem que falta", async () => {
  const { porta, mudar } = montar();
  mudar("em_dia", false);

  expect(await porta.consultar("projetos")).not.toHaveProperty("indisponiveis");
});
