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

it.each([
  { parada: "editarTarefa", codigo: "invalido", estado: "atencao", nome: "da edição" },
  { parada: "criarTarefa", codigo: "invalido", estado: "atencao", nome: "da criação" },
  { parada: "editarTarefa", codigo: "conflito_de_recibo", estado: "defeito", nome: "do recibo" },
])("um «excluir assim mesmo» basta depois da recusa $nome", async ({ parada, codigo, estado }) => {
  const mundo = cenario();
  // O serviço recusa sempre este comando, e o que se apoia nele fica sem anterior.
  const motor = motorCom(mundo, (direto) => ({
    async enviar(pedido) {
      if (!pedido.commands.some((comando) => comando.command === parada))
        return direto.enviar(pedido);
      return {
        contract: pedido.contract,
        request_id: pedido.request_id,
        epoch: pedido.epoch,
        server_time: mundo.relogio.agora(),
        results: pedido.commands.map((comando) => ({
          operation_id: comando.operation_id,
          error:
            comando.command === parada
              ? { code: codigo, message: "Recusada." }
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
  if (parada === "editarTarefa") await editar(motor, entityId, { title: "Texto recusado" });
  await motor.sincronizar();
  await excluir(motor, entityId);
  const presa = (await motor.visao()).pendencias[0];
  expect(presa?.estado).toBe(estado);

  await motor.resolver(entityId, {
    tipo: "enviar",
    operacao: presa?.operationId ?? "",
    visto: presa?.atual ?? null,
  });
  await motor.sincronizar();

  expect((await motor.visao()).pendencias).toEqual([]);
  expect(mundo.servidor.registros("conta-a")).toEqual([]);
});
