import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import type { Comando, RespostaDeEnvio, RespostaDeRecebimento } from "@app/sync/protocolo";
import { catalogoLocalDeTarefas } from "@app/tarefas/local";
import { tarefasNoServidor } from "@app/tarefas/servidor";
import { abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { expect, it } from "vitest";
import { textosAtuais } from "../../web/legal/textos.ts";

it("dois movimentos locais da mesma tarefa seguem os recibos e chegam à situação final", async () => {
  const ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefasNoServidor],
    conta: contaNoServidor,
  });
  try {
    const pessoa = await ambiente.pessoa();
    const outra = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
    await aceitar(ambiente.banco, outra.titular, textosAtuais());
    const id = ambiente.novoId();
    const criada = await pessoa.comando("criarTarefa", {
      entity_id: id,
      changes: { title: { next: "Sintética" }, description: { next: "" }, due_on: { next: null } },
    });
    expect(criada.corpo.receipt.result).toBe("applied");
    const enviados: Comando[] = [];
    const motor = criarMotor({
      catalogo: catalogoLocalDeTarefas,
      armazem: armazemEmMemoria(pessoa.titular),
      ids: { novo: ambiente.novoId },
      relogio: ambiente.relogio,
      transporte: {
        titular: pessoa.titular,
        async receber(pedido) {
          const resposta = await ambiente.api.tratar(
            new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
              method: "POST",
              headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
              body: JSON.stringify(pedido),
            }),
          );
          expect(resposta.status).toBe(200);
          return (await resposta.json()) as RespostaDeRecebimento;
        },
        async enviar(pedido) {
          const results: Extract<RespostaDeEnvio, { results: unknown }>["results"] = [];
          for (const comando of pedido.commands) {
            enviados.push(structuredClone(comando));
            const { corpo } = await pessoa.enviar(comando);
            if (corpo.receipt)
              results.push({ operation_id: comando.operation_id, receipt: corpo.receipt });
            else results.push({ operation_id: comando.operation_id, error: corpo.error });
          }
          return {
            contract: pedido.contract,
            epoch: pedido.epoch,
            request_id: pedido.request_id,
            server_time: ambiente.relogio.agora(),
            results,
          };
        },
      },
    });
    await motor.sincronizar();
    const vista = (await motor.visao()).registros.find((r) => r.entity_id === id);
    if (!vista) throw new Error("Tarefa ausente na cópia.");
    const primeiro = await motor.registrar({
      command: "moverTarefa",
      entityId: id,
      visto: { ...vista, fields: { ...vista.fields, board_move: null } },
      changes: { board_move: { source_column: "open", column: "in_progress", before_id: null } },
    });
    const vistaDepois = (await motor.visao()).registros.find((r) => r.entity_id === id);
    if (!vistaDepois || !primeiro.operationId) throw new Error("Primeiro movimento ausente.");
    const segundo = await motor.registrar({
      command: "moverTarefa",
      entityId: id,
      visto: {
        ...vistaDepois,
        fields: { ...vistaDepois.fields, status: "in_progress", board_move: null },
      },
      changes: { board_move: { source_column: "in_progress", column: "done", before_id: null } },
    });
    await motor.sincronizar();
    expect(enviados.map((c) => c.operation_id)).toEqual([
      primeiro.operationId,
      segundo.operationId,
    ]);
    expect(enviados[1]?.after).toBe(primeiro.operationId);
    expect((await motor.visao()).pendencias).toEqual([]);
    expect((await pessoa.consulta("listaDeTarefas")).corpo.data.tarefas).toMatchObject([
      { id, status: "done", version: 3 },
    ]);
    expect((await outra.consulta("listaDeTarefas")).corpo.data.tarefas).toEqual([]);
  } finally {
    await ambiente.fechar();
  }
});
