import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import { expect, it } from "vitest";
import { cenario, geradorRepetivel } from "./apoio.ts";

it("conserva uma edição de estado inicial virtual quando a carga não tem linha", async () => {
  const mundo = cenario();
  const id = "01990000-0000-7000-8000-000000000002";
  const motor = criarMotor({
    armazem: armazemEmMemoria("conta-a"),
    relogio: mundo.relogio,
    ids: geradorRepetivel(mundo.relogio, 1001),
    catalogo: { mudarPainel: { type: "perfil_sintetico", acao: "editar" } },
    registrosIniciais: [
      { type: "perfil_sintetico", entity_id: id, version: 1, fields: { state: null } },
    ],
    transporte: {
      titular: "conta-a",
      async receber(pedido) {
        return {
          contract: "sync/v1",
          request_id: pedido.request_id,
          status: "ok",
          server_time: mundo.relogio.agora(),
          epoch: "1",
          snapshot: pedido.cursor === null,
          changes: [],
          cursor: "1:0",
          has_more: false,
        };
      },
      async enviar(pedido) {
        return {
          contract: "sync/v1",
          request_id: pedido.request_id,
          error: { code: "indisponivel", message: "Fora" },
        };
      },
    },
  });
  const [inicial] = (await motor.visao()).registros;
  if (!inicial) throw new Error("Estado inicial ausente.");
  await motor.registrar({
    command: "mudarPainel",
    entityId: id,
    visto: inicial,
    changes: { state: "Escolha" },
  });
  await motor.sincronizar();
  expect((await motor.visao()).registros).toMatchObject([
    { entity_id: id, fields: { state: "Escolha" } },
  ]);
  expect((await motor.visao()).pendencias).toMatchObject([{ estado: "pendente" }]);
});

it("duas escolhas sem rede saem em ordem e a última chega ao serviço", async () => {
  const mundo = cenario();
  const id = "01990000-0000-7000-8000-000000000002";
  const armazem = armazemEmMemoria("conta-a");
  const ids = geradorRepetivel(mundo.relogio, 1002);
  let offline = true;
  let state: string | null = null;
  let version = 1;
  const recebidas: string[] = [];
  const abrir = () =>
    criarMotor({
      armazem,
      relogio: mundo.relogio,
      ids,
      catalogo: { mudarPainel: { type: "perfil_sintetico", acao: "editar" } },
      registrosIniciais: [
        { type: "perfil_sintetico", entity_id: id, version: 1, fields: { state: null } },
      ],
      transporte: {
        titular: "conta-a",
        async receber(pedido) {
          if (offline) throw new Error("sem rede");
          return {
            contract: "sync/v1",
            request_id: pedido.request_id,
            status: "ok",
            server_time: mundo.relogio.agora(),
            epoch: "1",
            snapshot: pedido.cursor === null,
            changes:
              state === null
                ? []
                : [
                    {
                      type: "perfil_sintetico",
                      entity_id: id,
                      version,
                      operation: "upsert",
                      fields: { state },
                    },
                  ],
            cursor: "ponto",
            has_more: false,
          };
        },
        async enviar(pedido) {
          if (offline) throw new Error("sem rede");
          const results = pedido.commands.map((comando) => {
            state = comando.changes.state?.next as string;
            recebidas.push(state);
            version++;
            return {
              operation_id: comando.operation_id,
              receipt: {
                contract: "sync/v1" as const,
                operation_id: comando.operation_id,
                entity_id: id,
                result: "applied" as const,
                code: null,
                message: null,
                version,
                change_number: version - 1,
                recorded_at: mundo.relogio.agora(),
                conflicts: [],
                last_change: null,
              },
            };
          });
          return {
            contract: "sync/v1",
            request_id: pedido.request_id,
            epoch: "1",
            server_time: mundo.relogio.agora(),
            results,
          };
        },
      },
    });
  const primeiro = abrir();
  for (const escolha of ["Trabalho", "Faculdade"]) {
    const [vista] = (await primeiro.visao()).registros;
    if (!vista) throw new Error("Estado inicial ausente.");
    await primeiro.registrar({
      command: "mudarPainel",
      entityId: id,
      visto: vista,
      changes: { state: escolha },
    });
  }
  expect(await primeiro.sincronizar()).toMatchObject({ situacao: "sem_rede" });
  primeiro.encerrar();
  offline = false;
  const reaberto = abrir();
  expect((await reaberto.visao()).registros).toMatchObject([{ fields: { state: "Faculdade" } }]);
  await reaberto.sincronizar();
  expect(recebidas).toEqual(["Trabalho", "Faculdade"]);
  expect(state).toBe("Faculdade");
  expect((await reaberto.visao()).pendencias).toEqual([]);
});

it("edita o registro que existe sem linha na cópia, e a conta vale antes de sair", async () => {
  const mundo = cenario();
  const id = "01990000-0000-7000-8000-000000000003";
  const enviados: unknown[] = [];
  const motor = criarMotor({
    armazem: armazemEmMemoria("conta-a"),
    relogio: mundo.relogio,
    ids: geradorRepetivel(mundo.relogio, 1003),
    catalogo: {
      ligar: { type: "vinculo_sintetico", acao: "editar", semRegistro: { alvo: null } },
    },
    transporte: {
      titular: "conta-a",
      async receber() {
        throw new Error("sem rede");
      },
      async enviar(pedido) {
        enviados.push(...pedido.commands);
        throw new Error("sem rede");
      },
    },
  });
  expect((await motor.visao()).registros).toEqual([]);
  await motor.registrar({
    command: "ligar",
    entityId: id,
    visto: { version: 1, fields: { alvo: null }, epoca: null, apos: null },
    changes: { alvo: "projeto-sintetico" },
  });

  const visao = await motor.visao();
  expect(visao.pendencias).toMatchObject([{ estado: "pendente" }]);
  expect(visao.registros).toMatchObject([
    { type: "vinculo_sintetico", entity_id: id, fields: { alvo: "projeto-sintetico" } },
  ]);
});
