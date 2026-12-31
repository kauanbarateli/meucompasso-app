import {
  CONTRATO,
  type Comando,
  type PedidoDeEnvio,
  type RespostaDeEnvio,
} from "@app/sync/protocolo";
import { describe, expect, test } from "vitest";
import {
  cenario,
  editar,
  enviarAMinha,
  motorCom,
  tarefaNova,
  tela,
  titulosNoServidor,
} from "./apoio.ts";

function comandosDe(resposta: RespostaDeEnvio) {
  return "error" in resposta ? [] : resposta.results;
}

describe("edição que se apoia em outra", () => {
  test("a segunda chega antes da primeira: recusa sem recibo, e depois as duas entram", async () => {
    const mundo = cenario();
    const token = mundo.servidor.abrirSessao("conta-a");
    const tarefa = "01970000-0000-7000-8000-000000000001";
    const criar: Comando = {
      contract: CONTRATO,
      command: "criarTarefa",
      operation_id: "01980000-0000-7000-8000-000000000001",
      entity_id: tarefa,
      observed_version: null,
      after: null,
      changes: { title: { next: "Proposta" } },
      created_at: mundo.relogio.agora(),
    };
    const editarDepois: Comando = {
      ...criar,
      command: "editarTarefa",
      operation_id: "01980000-0000-7000-8000-000000000002",
      after: criar.operation_id,
      changes: { title: { seen: "Proposta", next: "Enviar proposta" } },
    };
    const lote = (commands: Comando[]): PedidoDeEnvio => ({
      contract: CONTRATO,
      request_id: "pedido",
      epoch: "1",
      commands,
    });

    expect(comandosDe(mundo.servidor.enviar(token, lote([editarDepois])))).toMatchObject([
      { error: { code: "operacao_anterior_desconhecida" } },
    ]);
    expect(mundo.servidor.recibo("conta-a", editarDepois.operation_id)).toBeUndefined();

    mundo.servidor.enviar(token, lote([criar]));
    expect(comandosDe(mundo.servidor.enviar(token, lote([editarDepois])))).toMatchObject([
      { receipt: { result: "applied" } },
    ]);
    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Enviar proposta"]);
  });

  test("o motor guarda a segunda e reenvia na ordem", async () => {
    const mundo = cenario();
    let perderPrimeiro = true;
    const motor = motorCom(mundo, (direto) => ({
      enviar: (pedido) => {
        if (!perderPrimeiro) return direto.enviar(pedido);
        perderPrimeiro = false;
        return direto.enviar({ ...pedido, commands: pedido.commands.slice(1) });
      },
    }));
    const { entityId } = await motor.registrar({
      command: "criarTarefa",
      changes: tarefaNova("Proposta"),
    });
    await editar(motor, entityId, { title: "Enviar proposta" });

    await motor.sincronizar();
    await motor.sincronizar();

    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Enviar proposta"]);
    expect((await motor.visao()).pendencias).toEqual([]);
  });
});

describe("cliente que atualiza devagar", () => {
  test("recusa com código novo e campo novo: a operação fica pendente", async () => {
    const mundo = cenario();
    let novidade = true;
    const motor = motorCom(mundo, (direto) => ({
      enviar: async (pedido) => {
        const resposta = await direto.enviar(pedido);
        if (!novidade || "error" in resposta) return resposta;
        return {
          ...resposta,
          novo_campo: 1,
          results: pedido.commands.map((comando) => ({
            operation_id: comando.operation_id,
            error: { code: "cota_nova", message: "?", retry_after: 3 },
          })),
        };
      },
    }));
    await motor.registrar({
      command: "criarTarefa",
      changes: tarefaNova("Proposta"),
    });

    expect(await motor.sincronizar()).toEqual({ situacao: "adiado", codigo: "cota_nova" });
    expect((await motor.visao()).pendencias).toMatchObject([{ estado: "pendente" }]);
    novidade = false;
    await motor.sincronizar();
    expect((await motor.visao()).pendencias).toEqual([]);
  });

  test.each([
    ["applied", []],
    ["conflict", [{ estado: "conflito" }]],
    ["rejected", [{ estado: "corrigir" }]],
  ] as const)("recibo %s com código desconhecido: vale o result", async (result, esperado) => {
    const mundo = cenario();
    const motor = motorCom(mundo, (direto) => ({
      enviar: async (pedido) => {
        const resposta = await direto.enviar(pedido);
        if ("error" in resposta) return resposta;
        return {
          ...resposta,
          results: resposta.results.map((item) =>
            "receipt" in item
              ? { ...item, receipt: { ...item.receipt, result, code: "codigo_novo", extra: 1 } }
              : item,
          ),
        };
      },
    }));
    await motor.registrar({
      command: "criarTarefa",
      changes: tarefaNova("Proposta"),
    });
    await motor.sincronizar();

    expect((await motor.visao()).pendencias).toMatchObject(esperado);
  });

  test("código novo no pedido inteiro não derruba o motor nem descarta a edição", async () => {
    const mundo = cenario();
    const motor = motorCom(mundo, () => ({
      receber: async (pedido) => ({
        contract: CONTRATO,
        request_id: pedido.request_id,
        error: { code: "codigo_novo", message: "?" },
      }),
    }));
    await motor.registrar({
      command: "criarTarefa",
      changes: tarefaNova("Proposta"),
    });

    expect(await motor.sincronizar()).toEqual({ situacao: "adiado", codigo: "codigo_novo" });
    expect((await motor.visao()).pendencias).toHaveLength(1);
  });

  test("a operação citada sumiu: a pessoa escolhe duas vezes para não apagar o valor do serviço", async () => {
    const mundo = cenario();
    const enviados: Comando[] = [];
    const motor = motorCom(mundo, (direto) => ({
      enviar: (pedido) => {
        enviados.push(...pedido.commands);
        return direto.enviar(pedido);
      },
    }));
    const { entityId } = await motor.registrar({
      command: "criarTarefa",
      changes: tarefaNova("Proposta"),
    });
    await motor.sincronizar();
    const copia = mundo.servidor.copiar();
    await editar(motor, entityId, { title: "Primeira" });
    // A tela abre com a primeira ainda na fila, e ela chega antes de a pessoa salvar.
    const naTela = await tela(motor, entityId);
    await motor.sincronizar();
    // A restauração apaga o recibo da primeira, que o cliente não tem mais como reenviar.
    mundo.servidor.restaurar(copia);
    await editar(motor, entityId, { title: "Segunda" }, naTela);
    await motor.sincronizar();

    expect((await motor.visao()).pendencias).toMatchObject([
      { estado: "conferir", changes: { title: { next: "Segunda" } } },
    ]);
    await enviarAMinha(motor, entityId);
    await motor.sincronizar();

    expect(enviados.at(-1)).toMatchObject({ after: null });
    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Proposta"]);
    expect((await motor.visao()).pendencias).toMatchObject([
      { estado: "conflito", changes: { title: { next: "Segunda" } } },
    ]);
    await enviarAMinha(motor, entityId);
    await motor.sincronizar();
    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Segunda"]);
    expect((await motor.visao()).pendencias).toEqual([]);
  });
});
