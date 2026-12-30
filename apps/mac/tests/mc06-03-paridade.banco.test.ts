import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import type { RespostaDeEnvio, RespostaDeRecebimento } from "@app/sync/protocolo";
import { ordenarColunaDoQuadro } from "@app/tarefas/dominio";
import {
  catalogoLocalDeTarefas,
  detalheDaTarefa,
  leituraDasTarefasDoMotor,
  listaDeTarefas,
  tarefasDeHoje,
} from "@app/tarefas/local";
import { tarefasNoServidor } from "@app/tarefas/servidor";
import { abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { expect, it } from "vitest";
import { textosAtuais } from "../../web/legal/textos.ts";

it("cópia e serviço concordam em lista, filtros, detalhe e ordem do Quadro após movimentos", async () => {
  const ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefasNoServidor],
    conta: contaNoServidor,
  });
  try {
    const a = await ambiente.pessoa();
    const b = await ambiente.pessoa();
    await aceitar(ambiente.banco, a.titular, textosAtuais());
    await aceitar(ambiente.banco, b.titular, textosAtuais());
    const criar = async (pessoa: typeof a, titulo: string) => {
      const id = ambiente.novoId();
      const resultado = await pessoa.comando("criarTarefa", {
        entity_id: id,
        changes: {
          title: { next: titulo },
          description: { next: "" },
          due_on: { next: "2026-03-16" },
        },
      });
      expect(resultado.corpo.receipt.result).toBe("applied");
      return id;
    };
    const primeira = await criar(a, "Primeira");
    const segunda = await criar(a, "Segunda");
    const alheia = await criar(b, "Outra conta");
    const mover = async (id: string, antes: string, versao: number) => {
      const resposta = await a.comando("moverTarefa", {
        entity_id: id,
        observed_version: versao,
        changes: {
          board_move: {
            seen: null,
            next: { source_column: "open", column: "open", before_id: antes },
          },
        },
      });
      expect(resposta.corpo.receipt.result).toBe("applied");
    };
    await mover(segunda, primeira, 1);
    const motor = criarMotor({
      catalogo: catalogoLocalDeTarefas,
      armazem: armazemEmMemoria(a.titular),
      ids: { novo: ambiente.novoId },
      relogio: ambiente.relogio,
      transporte: {
        titular: a.titular,
        async receber(pedido) {
          const resposta = await ambiente.api.tratar(
            new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
              method: "POST",
              headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
              body: JSON.stringify(pedido),
            }),
          );
          expect(resposta.status).toBe(200);
          return (await resposta.json()) as RespostaDeRecebimento;
        },
        async enviar(pedido) {
          const results: Extract<RespostaDeEnvio, { results: unknown }>["results"] = [];
          for (const comando of pedido.commands) {
            const { corpo } = await a.enviar(comando);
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
    const conferir = async () => {
      const leitura = leituraDasTarefasDoMotor(await motor.visao());
      const local = await listaDeTarefas(leitura);
      const remoto = (await a.consulta("listaDeTarefas")).corpo.data;
      expect(local).toEqual(remoto);
      expect(ordenarColunaDoQuadro(local.tarefas, "open").map((t) => t.id)).toEqual(
        ordenarColunaDoQuadro(remoto.tarefas, "open").map((t) => t.id),
      );
      for (const status of ["open", "in_progress", "paused", "done", "cancelled"] as const) {
        expect(await listaDeTarefas(leitura, { status })).toEqual(
          (await a.consulta("listaDeTarefas", { status })).corpo.data,
        );
      }
      for (const id of [primeira, segunda])
        expect(await detalheDaTarefa(leitura, { id })).toEqual(
          (await a.consulta("detalheDaTarefa", { id })).corpo.data,
        );
      expect(await detalheDaTarefa(leitura, { id: alheia })).toBeNull();
      expect(
        await tarefasDeHoje(leitura, {
          agora: ambiente.relogio.agora(),
          fuso: (await a.consulta("tarefasDeHoje")).corpo.data.fuso,
        }),
      ).toEqual((await a.consulta("tarefasDeHoje")).corpo.data);
    };
    await motor.sincronizar();
    await conferir();
    await mover(primeira, segunda, 1);
    await motor.sincronizar();
    await conferir();
  } finally {
    await ambiente.fechar();
  }
});
