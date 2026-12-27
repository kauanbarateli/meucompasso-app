import type { Comando } from "@app/sync/protocolo";
import { expect, test } from "vitest";
import { cenario, geradorRepetivel, motorCom } from "./apoio.ts";

function inverter(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(inverter);
  if (valor === null || typeof valor !== "object") return valor;
  return Object.fromEntries(
    Object.entries(valor)
      .reverse()
      .map(([chave, item]) => [chave, inverter(item)]),
  );
}

test("adotar aceita o mesmo conteúdo reordenado e recusa outro valor ou outra conta", async () => {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, 612);
  const motor = motorCom(mundo);
  const comando: Comando = {
    contract: "sync/v1",
    operation_id: ids.novo(),
    entity_id: ids.novo(),
    command: "criarTarefa",
    created_at: mundo.relogio.agora(),
    observed_version: null,
    after: null,
    changes: { title: { next: "Primeiro" }, description: { next: "" }, due_on: { next: null } },
  };
  await Promise.all([motor.adotar("conta-a", comando), motor.adotar("conta-a", comando)]);
  await expect(motor.adotar("conta-a", inverter(comando) as Comando)).resolves.toBeUndefined();
  await expect(motor.adotar("conta-b", comando)).rejects.toThrow();
  await expect(
    motor.adotar("conta-a", {
      ...comando,
      changes: { ...comando.changes, title: { next: "Outro" } },
    }),
  ).rejects.toThrow();
  expect((await motor.visao()).pendencias).toMatchObject([
    { operationId: comando.operation_id, changes: comando.changes, estado: "conferir" },
  ]);
});

test("edição após a criação em dúvida mantém a ordem e o último texto", async () => {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, 613);
  const enviados: Comando[] = [];
  const motor = motorCom(mundo, (direto) => ({
    async enviar(pedido) {
      enviados.push(...structuredClone(pedido.commands));
      return direto.enviar(pedido);
    },
  }));
  const comando: Comando = {
    contract: "sync/v1",
    operation_id: ids.novo(),
    entity_id: ids.novo(),
    command: "criarTarefa",
    created_at: mundo.relogio.agora(),
    observed_version: null,
    after: null,
    changes: { title: { next: "Original" }, description: { next: "" }, due_on: { next: null } },
  };
  await motor.adotar("conta-a", comando);
  const [vista] = (await motor.visao()).registros;
  if (!vista) throw new Error("A criação não ficou visível.");
  const edicao = await motor.registrar({
    command: "editarTarefa",
    entityId: comando.entity_id,
    visto: vista,
    changes: { title: "Corrigido" },
  });
  await motor.sincronizar();
  const [presa] = (await motor.visao()).pendencias;
  if (!presa) throw new Error("A criação não ficou em conferência.");
  await motor.resolver(comando.entity_id, { tipo: "enviar", visto: presa.atual });
  await motor.sincronizar();
  expect(enviados.map(({ operation_id, after }) => ({ operation_id, after }))).toEqual([
    { operation_id: comando.operation_id, after: null },
    { operation_id: edicao.operationId, after: comando.operation_id },
  ]);
  expect(mundo.servidor.registros("conta-a")).toMatchObject([{ fields: { title: "Corrigido" } }]);
  expect(mundo.servidor.registros("conta-a")).toHaveLength(1);
});
