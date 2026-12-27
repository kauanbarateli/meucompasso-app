import { criarOperacao } from "@app/cliente/dados";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import type { Comando, RespostaDeEnvio, RespostaDeRecebimento } from "@app/sync/protocolo";
import { catalogoLocalDeTarefas } from "@app/tarefas/local";
import { tarefasNoServidor } from "@app/tarefas/servidor";
import { abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { expect, it } from "vitest";
import { textosAtuais } from "../../web/legal/textos.ts";

it("após 91 dias, edição e conclusão saem separadas e na ordem pela API", async () => {
  const ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefasNoServidor],
    conta: contaNoServidor,
  });
  try {
    const pessoa = await ambiente.pessoa();
    const outra = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
    await aceitar(ambiente.banco, outra.titular, textosAtuais());
    const entityId = ambiente.novoId();
    const criada = await pessoa.comando("criarTarefa", {
      entity_id: entityId,
      changes: { title: { next: "Original" }, description: { next: "" }, due_on: { next: null } },
    });
    expect(criada.corpo.receipt.result).toBe("applied");
    const enviados: Comando[] = [];
    const ids = { novo: ambiente.novoId };
    const motor = criarMotor({
      catalogo: catalogoLocalDeTarefas,
      armazem: armazemEmMemoria(pessoa.titular),
      ids,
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
    const edicao = criarOperacao(
      {
        command: "editarTarefa",
        entity_id: entityId,
        observed_version: 1,
        changes: { title: { seen: "Original", next: "Editada" } },
      },
      { ids, relogio: ambiente.relogio },
    );
    await motor.adotar(pessoa.titular, edicao as Comando);
    const [vista] = (await motor.visao()).registros;
    if (!vista) throw new Error("Tarefa não apareceu na cópia.");
    await motor.registrar({
      command: "concluirTarefa",
      entityId,
      visto: vista,
      changes: { status: "done" },
    });
    ambiente.relogio.avancar(91 * 86_400_000);
    await motor.sincronizar();
    const [presa] = (await motor.visao()).pendencias;
    if (!presa) throw new Error("Edição não aguardou conferência.");
    await motor.resolver(entityId, { tipo: "enviar", visto: presa.atual });
    expect((await motor.visao()).pendencias.map((p) => p.command)).toEqual([
      "editarTarefa",
      "concluirTarefa",
    ]);
    await motor.sincronizar();
    expect(enviados.map(({ command }) => command)).toEqual(["editarTarefa", "concluirTarefa"]);
    expect(Object.keys(enviados[0]?.changes ?? {})).toEqual(["title"]);
    expect(Object.keys(enviados[1]?.changes ?? {})).toEqual(["status"]);
    expect(enviados[1]?.after).toBe(enviados[0]?.operation_id);
    expect((await pessoa.consulta("listaDeTarefas")).corpo.data.tarefas).toMatchObject([
      { id: entityId, title: "Editada", status: "done" },
    ]);
    expect((await outra.consulta("listaDeTarefas")).corpo.data.tarefas).toEqual([]);
    expect((await motor.visao()).pendencias).toEqual([]);
  } finally {
    await ambiente.fechar();
  }
});

it("o motor da conta B não altera nem recebe a tarefa da conta A", async () => {
  const ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefasNoServidor],
    conta: contaNoServidor,
  });
  try {
    const a = await ambiente.pessoa();
    const b = await ambiente.pessoa();
    await aceitar(ambiente.banco, a.titular, textosAtuais());
    await aceitar(ambiente.banco, b.titular, textosAtuais());
    const idDeA = ambiente.novoId();
    const titulo = "Tarefa particular sintética de A";
    const criada = await a.comando("criarTarefa", {
      entity_id: idDeA,
      changes: { title: { next: titulo }, description: { next: "" }, due_on: { next: null } },
    });
    expect(criada.corpo.receipt.result).toBe("applied");
    const ids = { novo: ambiente.novoId };
    const motor = criarMotor({
      catalogo: catalogoLocalDeTarefas,
      armazem: armazemEmMemoria(b.titular),
      ids,
      relogio: ambiente.relogio,
      transporte: {
        titular: b.titular,
        async receber(pedido) {
          const resposta = await ambiente.api.tratar(
            new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
              method: "POST",
              headers: { ...b.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
              body: JSON.stringify(pedido),
            }),
          );
          expect(resposta.status).toBe(200);
          return (await resposta.json()) as RespostaDeRecebimento;
        },
        async enviar(pedido) {
          const results: Extract<RespostaDeEnvio, { results: unknown }>["results"] = [];
          for (const comando of pedido.commands) {
            const { corpo } = await b.enviar(comando);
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
    expect(JSON.stringify(await motor.visao())).not.toContain(titulo);
    const tentativa = criarOperacao(
      {
        command: "editarTarefa",
        entity_id: idDeA,
        observed_version: 1,
        changes: { title: { seen: "valor imaginado", next: "Alteração de B" } },
      },
      { ids, relogio: ambiente.relogio },
    );
    await motor.adotar(b.titular, tentativa as Comando);
    await motor.sincronizar();
    expect((await a.consulta("listaDeTarefas")).corpo.data.tarefas).toMatchObject([
      { id: idDeA, title: titulo },
    ]);
    expect((await b.consulta("listaDeTarefas")).corpo.data.tarefas).toEqual([]);
    expect(JSON.stringify(await motor.visao())).not.toContain(titulo);
  } finally {
    await ambiente.fechar();
  }
}, 120_000);
