import { instante } from "@app/base/tempo";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor, type Motor } from "@app/sync/motor";
import type { RespostaDeEnvio, RespostaDeRecebimento } from "@app/sync/protocolo";
import { catalogoLocalDeTarefas, leituraDasTarefasDoMotor } from "@app/tarefas/local";
import { tarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { expect, it } from "vitest";
import { textosAtuais } from "../../web/legal/textos.ts";

async function mudarSituacao(motor: Motor, entityId: string, status: "done" | "open") {
  const [visto] = (await motor.visao()).registros;
  if (!visto) throw new Error("A tarefa desapareceu da visão local.");
  await motor.registrar({
    command: status === "done" ? "concluirTarefa" : "reabrirTarefa",
    entityId,
    visto: { ...visto, fields: { ...visto.fields, status: visto.fields.status ?? "open" } },
    changes: { status },
  });
}

function motorNaApi(ambiente: Ambiente, pessoa: Pessoa) {
  const aplicadas: { comando: string; after: string | null; id: string; versao: number }[] = [];
  const tentativas: string[] = [];
  let perderRecibo = false;
  let desvio = 0;
  const motor = criarMotor({
    catalogo: catalogoLocalDeTarefas,
    armazem: armazemEmMemoria(pessoa.titular),
    ids: { novo: ambiente.novoId },
    relogio: {
      agora: () => instante(new Date(Date.parse(ambiente.relogio.agora()) + desvio).toISOString()),
    },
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
          tentativas.push(comando.operation_id);
          const { corpo } = await pessoa.enviar(comando);
          if (perderRecibo) {
            perderRecibo = false;
            throw new Error("O serviço recebeu o pedido, mas o recibo se perdeu.");
          }
          if (corpo.receipt) {
            const { result, version } = corpo.receipt;
            if (result === "applied") {
              aplicadas.push({
                comando: comando.command,
                after: comando.after,
                id: comando.operation_id,
                versao: version,
              });
            }
            results.push({ operation_id: comando.operation_id, receipt: corpo.receipt });
          } else {
            results.push({ operation_id: comando.operation_id, error: corpo.error });
          }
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
  return {
    motor,
    aplicadas,
    tentativas,
    perderProximoRecibo() {
      perderRecibo = true;
    },
    adiantarRelogio(dias: number) {
      desvio += dias * 86_400_000;
    },
  };
}

it.each([
  { recusa: "antes", reabre: false },
  { recusa: "antes", reabre: true },
  { recusa: "depois", reabre: false },
  { recusa: "depois", reabre: true },
])("corrige a criação recusada $recusa de concluir, reabre=$reabre", async ({ recusa, reabre }) => {
  const ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefasNoServidor],
    conta: contaNoServidor,
  });
  try {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
    const { motor, aplicadas } = motorNaApi(ambiente, pessoa);
    const { entityId } = await motor.registrar({
      command: "criarTarefa",
      changes: { title: "x".repeat(201), description: "Texto guardado", due_on: "2026-03-16" },
    });
    if (recusa === "antes") await motor.sincronizar();
    await mudarSituacao(motor, entityId, "done");
    if (reabre) await mudarSituacao(motor, entityId, "open");
    const [vista] = (await motor.visao()).registros;
    if (!vista) throw new Error("A tarefa desapareceu da visão local.");
    await motor.registrar({
      command: "editarTarefa",
      entityId,
      visto: vista,
      changes: { description: "Texto final" },
    });
    if (recusa === "depois") await motor.sincronizar();

    const { pendencias } = await motor.visao();
    const [criacao, conclusao] = pendencias;
    expect(criacao).toMatchObject({ command: "criarTarefa", estado: "corrigir" });
    expect(conclusao?.estado).toBe(recusa === "antes" ? "pendente" : "conflito");
    const status = reabre ? "open" : "done";
    expect(await leituraDasTarefasDoMotor(await motor.visao()).listar()).toMatchObject([
      { status },
    ]);

    await motor.resolver(entityId, {
      tipo: "enviar",
      visto: criacao?.atual ?? null,
      correcoes: { title: "Tarefa corrigida" },
    });
    await motor.sincronizar();

    const esperado = [
      {
        id: entityId,
        title: "Tarefa corrigida",
        description: "Texto final",
        status,
        version: reabre ? 3 : 2,
      },
    ];
    expect((await pessoa.consulta("listaDeTarefas")).corpo.data?.tarefas).toMatchObject(esperado);
    expect(await leituraDasTarefasDoMotor(await motor.visao()).listar()).toMatchObject(esperado);
    expect((await motor.visao()).pendencias).toEqual([]);
    expect(aplicadas.map(({ comando, versao }) => [comando, versao])).toEqual([
      ["criarTarefa", 1],
      ["concluirTarefa", 2],
      ...(reabre ? [["reabrirTarefa", 3]] : []),
    ]);
    expect(aplicadas.map(({ after }) => after)).toEqual([
      null,
      ...aplicadas.slice(0, -1).map(({ id }) => id),
    ]);
  } finally {
    await ambiente.fechar();
  }
});

it("depois de perder o recibo, só a confirmação repete o mesmo identificador", async () => {
  const ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefasNoServidor],
    conta: contaNoServidor,
  });
  try {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
    const prova = motorNaApi(ambiente, pessoa);
    const { motor, tentativas } = prova;
    await motor.sincronizar();
    const { entityId, operationId } = await motor.registrar({
      command: "criarTarefa",
      changes: { title: "Uma só tarefa", description: "", due_on: "2026-03-16" },
    });
    prova.perderProximoRecibo();
    await motor.sincronizar();
    const esperadas = [{ id: entityId, title: "Uma só tarefa", version: 1 }];
    expect((await pessoa.consulta("listaDeTarefas")).corpo.data?.tarefas).toMatchObject(esperadas);

    prova.adiantarRelogio(61);
    await motor.sincronizar();
    await motor.sincronizar();
    const [presa] = (await motor.visao()).pendencias;
    expect(presa).toMatchObject({ operationId, estado: "conferir", recibo: null });
    expect(tentativas).toEqual([operationId]);
    if (!presa) throw new Error("A confirmação deixou de aparecer na fila.");

    await motor.resolver(entityId, {
      tipo: "enviar",
      operacao: presa.operationId,
      visto: presa.atual,
    });
    await motor.sincronizar();

    expect(tentativas).toEqual([operationId, operationId]);
    expect((await motor.visao()).pendencias).toEqual([]);
    expect((await pessoa.consulta("listaDeTarefas")).corpo.data?.tarefas).toMatchObject(esperadas);
    expect(await leituraDasTarefasDoMotor(await motor.visao()).listar()).toMatchObject(esperadas);
  } finally {
    await ambiente.fechar();
  }
});

it("criação recusada usa título corrigido por edição na API", async () => {
  const ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefasNoServidor],
    conta: contaNoServidor,
  });
  try {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
    const { motor } = motorNaApi(ambiente, pessoa);
    const { entityId } = await motor.registrar({
      command: "criarTarefa",
      changes: { title: "x".repeat(201), description: "", due_on: null },
    });
    await motor.sincronizar();
    const [vista] = (await motor.visao()).registros;
    if (!vista) throw new Error("A tarefa desapareceu da visão local.");
    await motor.registrar({
      command: "editarTarefa",
      entityId,
      visto: vista,
      changes: { title: "Corrigida" },
    });
    const [presa] = (await motor.visao()).pendencias;
    await motor.resolver(entityId, { tipo: "enviar", visto: presa?.atual ?? null });
    await motor.sincronizar();
    expect((await pessoa.consulta("listaDeTarefas")).corpo.data?.tarefas).toMatchObject([
      { id: entityId, title: "Corrigida" },
    ]);
    expect(await leituraDasTarefasDoMotor(await motor.visao()).listar()).toMatchObject([
      { id: entityId, title: "Corrigida" },
    ]);
    expect((await motor.visao()).pendencias).toEqual([]);
  } finally {
    await ambiente.fechar();
  }
});
