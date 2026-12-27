import { expect, it } from "vitest";
import { cenario, motorCom, tarefaNova } from "./apoio.ts";

it("guarda a mudança durante indisponibilidade e envia a mesma operação uma vez ao retomar", async () => {
  const mundo = cenario();
  let pausada = true;
  const motor = motorCom(mundo, (direto) => ({
    async enviar(pedido) {
      if (pausada)
        return {
          contract: pedido.contract,
          request_id: pedido.request_id,
          error: { code: "indisponivel", message: "" },
        };
      return direto.enviar(pedido);
    },
  }));
  const { operationId } = await motor.registrar({
    command: "criarTarefa",
    changes: tarefaNova("Sintético"),
  });
  expect(await motor.sincronizar()).toMatchObject({ situacao: "adiado", codigo: "indisponivel" });
  expect((await motor.visao()).pendencias).toHaveLength(1);
  expect(mundo.servidor.efeitos("conta-a")).toEqual([]);
  pausada = false;
  await motor.sincronizar();
  expect((await motor.visao()).pendencias).toHaveLength(0);
  expect(mundo.servidor.efeitos("conta-a")).toEqual([operationId]);
});
