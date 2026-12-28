/**
 * Projetos escritos sem rede no Mac: o que a tela manda entra na fila do motor, sai na ordem quando
 * a rede volta, e o conflito espera a pessoa. O motor é o de verdade; o serviço, um simulado.
 */
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { relogioControlado } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { catalogoLocalDeProjetos } from "@app/projetos/local";
import { catalogoLocalDeTarefas } from "@app/tarefas/local";
import { expect, it } from "vitest";
import { armazemEmMemoria } from "../../../packages/sync/memoria.ts";
import { criarMotor } from "../../../packages/sync/motor.ts";
import type { Campos, Comando } from "../../../packages/sync/protocolo.ts";
import { escolhasDosProjetos } from "../pacote/escolhas-da-fila.ts";
import { ligarProjetosAoMotor } from "../pacote/projetos-do-motor.ts";

const PROJETO = "01990000-0000-7000-8000-000000000001";
const TAREFA = "01990000-0000-7000-8000-000000000002";

type Registro = { type: string; entity_id: string; version: number; fields: Campos };

async function montar() {
  const relogio = relogioControlado(instante("2026-03-17T12:00:00.000Z"));
  let contador = 0;
  const ids = criarGeradorDeIds({
    relogio,
    preencherComAleatorios: (bytes) => bytes.fill(++contador % 250),
  });
  let comRede = true;
  const enviados: string[] = [];
  /** Os comandos que o serviço vai recusar por conflito, com o que ele tem no campo. */
  const conflitos = new Map<string, { field: string; current: string }>();
  const servico = new Map<string, Registro>(
    [
      {
        type: "projeto",
        entity_id: PROJETO,
        version: 1,
        fields: { name: "Aurora", archived: false, created_at: "2026-03-16T14:00:00.000000Z" },
      },
      {
        type: "tarefa",
        entity_id: TAREFA,
        version: 1,
        fields: {
          title: "Etapa",
          description: "",
          status: "open",
          due_on: null,
          due_time: null,
          completed_at: null,
        },
      },
    ].map((registro) => [`${registro.type}~${registro.entity_id}`, registro]),
  );
  const catalogo = { ...catalogoLocalDeTarefas, ...catalogoLocalDeProjetos };

  const motor = criarMotor({
    armazem: armazemEmMemoria("conta-a"),
    relogio,
    ids,
    catalogo,
    transporte: {
      titular: "conta-a",
      async receber(pedido) {
        if (!comRede) throw new Error("sem rede");
        return {
          contract: "sync/v1",
          request_id: pedido.request_id,
          status: "ok",
          server_time: relogio.agora(),
          epoch: "1",
          snapshot: pedido.cursor === null,
          changes: [...servico.values()].map((r) => ({ ...r, operation: "upsert" as const })),
          cursor: "ponto",
          has_more: false,
        };
      },
      async enviar(pedido) {
        if (!comRede) throw new Error("sem rede");
        const results = pedido.commands.map((comando: Comando) => {
          enviados.push(comando.command);
          const entrada = catalogo[comando.command];
          if (!entrada) throw new Error("Comando desconhecido.");
          const chave = `${entrada.type}~${comando.entity_id}`;
          const atual = servico.get(chave);
          const conflito = conflitos.get(comando.command);
          const version = conflito ? 2 : (atual?.version ?? (entrada.acao === "criar" ? 0 : 1)) + 1;
          if (conflito && atual) {
            servico.set(chave, {
              ...atual,
              version,
              fields: { ...atual.fields, [conflito.field]: conflito.current },
            });
          } else if (entrada.acao === "excluir") {
            servico.delete(chave);
          } else {
            const novos = Object.fromEntries(
              Object.entries(comando.changes).map(([campo, { next }]) => [campo, next]),
            ) as Campos;
            servico.set(chave, {
              type: entrada.type,
              entity_id: comando.entity_id,
              version,
              fields: { ...atual?.fields, ...novos },
            });
          }
          return {
            operation_id: comando.operation_id,
            receipt: {
              contract: "sync/v1" as const,
              operation_id: comando.operation_id,
              entity_id: comando.entity_id,
              result: conflito ? ("conflict" as const) : ("applied" as const),
              code: conflito ? "conflito" : null,
              message: null,
              version,
              change_number: version,
              recorded_at: relogio.agora(),
              conflicts: conflito ? [conflito] : [],
              last_change: null,
            },
          };
        });
        return {
          contract: "sync/v1",
          request_id: pedido.request_id,
          epoch: "1",
          server_time: relogio.agora(),
          results,
        };
      },
    },
  });
  await motor.sincronizar();

  const base: PortaDeDados = {
    conta: "conta-a",
    async consultar() {
      if (!comRede) throw new FalhaDeDados("sem_internet", "Sem internet.");
      return { origem: "serviço" };
    },
    async enviar() {
      throw new FalhaDeDados("sem_internet", "Sem internet.");
    },
  };
  const porta = ligarProjetosAoMotor(
    base,
    { ...motor, retomar: async () => {}, fuso: () => "America/Sao_Paulo" } as never,
    relogio,
    () => true,
    () => !comRede,
  );
  const enviar = (
    command: string,
    entity_id: string,
    observed_version: number | null,
    changes: Comando["changes"],
  ) =>
    porta.enviar(
      criarOperacao({ command, entity_id, observed_version, changes }, { ids, relogio }),
    );

  return {
    porta,
    motor,
    ids,
    enviar,
    enviados,
    conflitos,
    rede(ligada: boolean) {
      comRede = ligada;
    },
  };
}

const guardado = { codigo: "guardado_na_fila" };

it("cria e liga sem rede, conta na hora e envia na ordem quando a rede volta", async () => {
  const { porta, motor, ids, enviar, enviados, rede } = await montar();
  rede(false);
  const novo = ids.novo();

  await expect(
    enviar("criarProjeto", novo, null, { name: { next: "Boreal" } }),
  ).rejects.toMatchObject(guardado);
  await expect(
    enviar("vincularTarefa", TAREFA, 1, { project: { seen: null, next: novo } }),
  ).rejects.toMatchObject(guardado);
  await expect(
    enviar("concluirTarefa", TAREFA, 1, { status: { seen: "open", next: "done" } }),
  ).rejects.toMatchObject(guardado);

  // O projeto nascido aqui fica por último, como o mais novo.
  expect(await porta.consultar("projetos")).toMatchObject({
    projetos: [
      { nome: "Aurora", progresso: { concluidas: 0, contam: 0 } },
      { nome: "Boreal", progresso: { concluidas: 1, contam: 1, porcentagem: 100 } },
    ],
  });
  expect(enviados).toEqual([]);

  rede(true);
  await motor.sincronizar();
  await motor.sincronizar();
  expect(enviados).toEqual(["criarProjeto", "vincularTarefa", "concluirTarefa"]);
  expect((await motor.visao()).pendencias).toEqual([]);
  // Com tudo na cópia, a conta volta a ser a do serviço.
  expect(await porta.consultar("projetos")).toEqual({ origem: "serviço" });
});

it("a tela de antes não grava por cima", async () => {
  const { motor, enviar, rede } = await montar();
  rede(false);

  await expect(
    enviar("editarProjeto", PROJETO, 1, { name: { seen: "Nome antigo", next: "Boreal" } }),
  ).rejects.toMatchObject({ codigo: "copia_mudou" });
  expect((await motor.visao()).pendencias).toEqual([]);
});

it("a exclusão que ainda não saiu se desfaz sem rede, e nada vai ao serviço", async () => {
  const { motor, enviar, enviados, rede } = await montar();
  rede(false);

  await expect(enviar("excluirProjeto", PROJETO, 1, {})).rejects.toMatchObject(guardado);
  await expect(
    enviar("restaurarProjeto", PROJETO, 2, { deleted: { seen: true, next: false } }),
  ).rejects.toMatchObject(guardado);

  expect((await motor.visao()).pendencias).toEqual([]);
  rede(true);
  await motor.sincronizar();
  expect(enviados).toEqual([]);
});

it("o vínculo espera a tarefa que ainda pede confirmação", async () => {
  const { porta, motor, ids, enviar, enviados } = await montar();
  const tarefa = ids.novo();
  // Como o envio de Tarefas guarda o que pode ter chegado ao serviço.
  await motor.adotar("conta-a", {
    contract: "sync/v1",
    command: "criarTarefa",
    operation_id: ids.novo(),
    entity_id: tarefa,
    observed_version: null,
    after: null,
    changes: { title: { next: "Nova" }, description: { next: "" }, due_on: { next: null } },
    created_at: "2026-03-17T12:00:00.000Z",
  } as Comando);

  await expect(
    enviar("vincularTarefa", tarefa, 1, { project: { seen: null, next: PROJETO } }),
  ).rejects.toMatchObject(guardado);
  await porta.retomar();
  await motor.sincronizar();

  expect(enviados).toEqual([]);
  expect((await motor.visao()).pendencias.map(({ command, estado }) => [command, estado])).toEqual([
    ["criarTarefa", "conferir"],
    ["vincularTarefa", "conferir"],
  ]);
});

it("o nome mudado nos dois lados vira escolha, com o que cada um escreveu", async () => {
  const { motor, enviar, conflitos, rede } = await montar();
  rede(false);
  await expect(
    enviar("editarProjeto", PROJETO, 1, { name: { seen: "Aurora", next: "Daqui" } }),
  ).rejects.toMatchObject(guardado);
  conflitos.set("editarProjeto", { field: "name", current: "De lá" });
  rede(true);
  await motor.sincronizar();
  await motor.sincronizar();

  expect(escolhasDosProjetos(await motor.visao())).toMatchObject([
    {
      id: PROJETO,
      tipo: "projeto",
      campos: [
        {
          campo: "name",
          rotulo: "Nome do projeto",
          textos: { meu: "Daqui", outro: "De lá" },
        },
      ],
    },
  ]);
});

it("arquivar e desfazer um projeto sem rede entram na fila em ordem", async () => {
  const { motor, enviar, enviados, rede } = await montar();
  rede(false);
  await expect(
    enviar("arquivarProjeto", PROJETO, 1, { archived: { seen: false, next: true } }),
  ).rejects.toMatchObject(guardado);
  await expect(
    enviar("desarquivarProjeto", PROJETO, 1, { archived: { seen: true, next: false } }),
  ).rejects.toMatchObject(guardado);
  expect((await motor.visao()).pendencias.map((pendencia) => pendencia.command)).toEqual([
    "arquivarProjeto",
    "desarquivarProjeto",
  ]);
  rede(true);
  await motor.sincronizar();
  await motor.sincronizar();
  expect(enviados).toEqual(["arquivarProjeto", "desarquivarProjeto"]);
});

it("o vínculo de tarefa externa exige rede e não entra na fila local", async () => {
  const { motor, ids, enviar, rede } = await montar();
  const externa = ids.novo();
  rede(false);
  await expect(
    enviar("vincularTarefa", externa, 1, { project: { seen: null, next: PROJETO } }),
  ).rejects.toMatchObject({ codigo: "sem_internet" });
  expect((await motor.visao()).pendencias).toEqual([]);
});

it("preserva a descrição criada sem rede na projeção e no envio", async () => {
  const { porta, motor, ids, enviar, rede } = await montar();
  rede(false);
  const novo = ids.novo();
  await expect(
    enviar("criarProjeto", novo, null, {
      name: { next: "Boreal" },
      description: { next: "Texto do projeto" },
    }),
  ).rejects.toMatchObject(guardado);
  expect(
    (await motor.visao()).registros.find((item) => item.entity_id === novo)?.fields,
  ).toMatchObject({ name: "Boreal", description: "Texto do projeto" });
  expect(await porta.consultar("projetos")).toMatchObject({
    projetos: expect.arrayContaining([
      expect.objectContaining({ nome: "Boreal", descricao: "Texto do projeto" }),
    ]),
  });
  rede(true);
  await motor.sincronizar();
  expect(
    (await motor.visao()).registros.find((item) => item.entity_id === novo)?.fields.description,
  ).toBe("Texto do projeto");
});
