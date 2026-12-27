import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import { expect, it, vi } from "vitest";
import { CATALOGO, cenario, geradorRepetivel, tarefaNova } from "./apoio.ts";

it("pausa no aceite pendente: guarda a fila e preserva o acesso", async () => {
  const { relogio } = cenario();
  const ids = geradorRepetivel(relogio, 20);
  const enviar = vi.fn();
  const motor = criarMotor({
    armazem: armazemEmMemoria("conta-a"),
    catalogo: CATALOGO,
    relogio,
    ids,
    transporte: {
      titular: "conta-a",
      enviar,
      receber: async ({ request_id, contract }) => ({
        request_id,
        contract,
        error: { code: "aceite_pendente", message: "" },
      }),
    },
  });
  await motor.registrar({ command: "criarTarefa", changes: tarefaNova("Guiar o ensaio") });
  expect(await motor.sincronizar()).toEqual({ situacao: "pausado", codigo: "aceite_pendente" });
  expect(enviar).not.toHaveBeenCalled();
  expect((await motor.visao()).pendencias).toHaveLength(1);
});
