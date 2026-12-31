import { armazemEmMemoria, transporteEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import { CONTRATO, type RespostaDeRecebimento } from "@app/sync/protocolo";
import { expect, it } from "vitest";
import { CATALOGO, cenario, criarTarefa, geradorRepetivel } from "./apoio.ts";

it("aplica a exclusão da conferência na carga em andamento e conserva a cópia publicada durante uma queda", async () => {
  const { aparelho, relogio, servidor } = cenario();
  const web = aparelho("conta-a");
  await criarTarefa(web, "Cópia já disponível");
  await web.motor.sincronizar();
  const transporte = transporteEmMemoria(servidor, servidor.abrirSessao("conta-a"), "conta-a");
  const armazem = armazemEmMemoria("conta-a");
  let forcar: ((request_id: string, cursor: string | null) => RespostaDeRecebimento) | undefined;
  const abrir = () =>
    criarMotor({
      armazem,
      catalogo: CATALOGO,
      relogio,
      ids: geradorRepetivel(relogio, 46),
      transporte: {
        ...transporte,
        receber: async (pedido) =>
          forcar ? forcar(pedido.request_id, pedido.cursor) : transporte.receber(pedido),
      },
    });
  const mac = abrir();
  await mac.sincronizar();

  const id = "01990000-0000-7000-8000-000000000020";
  const hora = relogio.agora();
  const comum = { contract: CONTRATO, epoch: "nova", server_time: hora } as const;
  forcar = (request_id, cursor) => {
    if (cursor === "primeira") throw new Error("sem rede");
    if (cursor !== null) return { ...comum, request_id, status: "cursor_expired" };
    return {
      ...comum,
      request_id,
      status: "ok",
      snapshot: true,
      has_more: true,
      cursor: "primeira",
      changes: [
        {
          type: "tarefa",
          entity_id: id,
          version: 1,
          operation: "upsert",
          fields: { title: "Foi excluída" },
        },
      ],
    };
  };
  expect(await mac.sincronizar()).toMatchObject({ situacao: "sem_rede" });
  expect((await mac.visao()).registros.map((linha) => linha.fields.title)).toEqual([
    "Cópia já disponível",
  ]);
  mac.encerrar();

  forcar = (request_id, cursor) => ({
    ...comum,
    request_id,
    status: "ok",
    snapshot: cursor === "primeira",
    has_more: false,
    cursor: "diario",
    changes:
      cursor === "primeira"
        ? [{ type: "tarefa", entity_id: id, version: 2, operation: "delete" }]
        : [],
  });
  const reaberto = abrir();
  await reaberto.sincronizar();
  expect((await reaberto.visao()).registros).toEqual([]);
});
