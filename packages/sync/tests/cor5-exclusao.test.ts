import { expect, it } from "vitest";
import { cenario, editar, excluir, motorCom, tarefaNova } from "./apoio.ts";

it("exclusão recusada por anterior desconhecida sai sem descartar a edição em atenção", async () => {
  const mundo = cenario();
  let recusar = false;
  const motor = motorCom(mundo, (direto) => ({
    async enviar(pedido) {
      if (!recusar) return direto.enviar(pedido);
      return {
        contract: pedido.contract,
        request_id: pedido.request_id,
        epoch: pedido.epoch,
        server_time: mundo.relogio.agora(),
        results: pedido.commands.map((comando) => ({
          operation_id: comando.operation_id,
          error:
            comando.command === "editarTarefa"
              ? { code: "invalido", message: "Recusada." }
              : { code: "operacao_anterior_desconhecida", message: "Não aplicada." },
        })),
      };
    },
  }));
  const { entityId } = await motor.registrar({
    command: "criarTarefa",
    changes: tarefaNova("Original"),
  });
  await motor.sincronizar();
  const edicao = await editar(motor, entityId, { title: "Texto guardado" });
  const exclusao = await excluir(motor, entityId);
  if (!edicao.operationId || !exclusao.operationId)
    throw new Error("A edição e a exclusão precisam estar na fila.");
  recusar = true;
  await motor.sincronizar();
  const pendencias = (await motor.visao()).pendencias;
  const presa = pendencias.find((item) => item.operationId === edicao.operationId);
  expect(presa?.estado).toBe("atencao");
  await motor.resolver(entityId, {
    tipo: "descartar_exclusao",
    operacao: edicao.operationId,
    exclusao: exclusao.operationId,
    visto: presa?.atual ?? null,
  });
  expect((await motor.visao()).pendencias).toMatchObject([
    {
      operationId: edicao.operationId,
      estado: "atencao",
      changes: { title: { next: "Texto guardado" } },
    },
  ]);
  expect(mundo.servidor.registros("conta-a")).toMatchObject([{ fields: { title: "Original" } }]);
});
