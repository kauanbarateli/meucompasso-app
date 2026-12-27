/** Enviar de novo é a mesma operação. Identificador novo só quando a pessoa pede. */
import { armazemEmMemoria } from "@app/sync/memoria";
import { describe, expect, test } from "vitest";
import {
  cenario,
  criarTarefa,
  DIA,
  editar,
  enviarAMinha,
  excluir,
  motorCom,
  tarefaNova,
  titulosNoServidor,
} from "./apoio.ts";

describe("enviar de novo", () => {
  test("criação em voo, relógio do aparelho salta e a original chega depois: uma tarefa", async () => {
    const mundo = cenario();
    const armazem = armazemEmMemoria("conta-a");
    let desvio = 0;
    const relogio = {
      agora: () =>
        new Date(Date.parse(mundo.relogio.agora()) + desvio).toISOString() as ReturnType<
          typeof mundo.relogio.agora
        >,
    };
    let chegar = () => {};
    const antes = motorCom(
      mundo,
      (direto) => ({
        enviar: async (pedido) => {
          chegar = () => void direto.enviar(pedido);
          throw new Error("sem resposta");
        },
      }),
      { armazem, relogio },
    );
    await antes.sincronizar();
    const { entityId, operationId } = await antes.registrar({
      command: "criarTarefa",
      changes: tarefaNova("Única"),
    });
    await antes.sincronizar();

    desvio = 90 * DIA;
    const depois = motorCom(mundo, undefined, { armazem, relogio });
    await depois.sincronizar();
    expect((await depois.visao()).pendencias).toMatchObject([{ estado: "conferir" }]);
    await enviarAMinha(depois, entityId);
    await depois.sincronizar();
    chegar();
    await depois.sincronizar();

    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Única"]);
    expect(mundo.servidor.efeitos("conta-a")).toEqual([operationId]);
  });

  test("identificador já usado: fica para a pessoa, e só 'como nova' troca o identificador", async () => {
    const { relogio, servidor, aparelho } = cenario();
    const mac = aparelho("conta-a");
    const web = aparelho("conta-a");
    const primeiro = await criarTarefa(mac, "Guardada");
    mac.rede.perderEnvios = 1;
    await mac.motor.sincronizar();
    await web.motor.sincronizar();
    await excluir(web, primeiro);
    await web.motor.sincronizar();
    relogio.avancar(91 * DIA);
    servidor.limpar();
    await mac.motor.sincronizar();
    expect((await mac.motor.visao()).pendencias).toMatchObject([{ estado: "conferir" }]);

    // A mesma operação: o recibo já foi apagado, e o serviço diz que o identificador foi usado.
    await enviarAMinha(mac, primeiro);
    await mac.motor.sincronizar();
    expect(servidor.registros("conta-a")).toEqual([]);
    expect((await mac.motor.visao()).pendencias).toMatchObject([
      { estado: "corrigir", recibo: { result: "rejected", code: "invalido" } },
    ]);

    await mac.motor.resolver(primeiro, { tipo: "enviar_como_nova", visto: null });
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Guardada"]);
    const [novo] = servidor.registros("conta-a");
    expect(novo?.entity_id).not.toBe(primeiro);
    expect((await mac.motor.visao()).pendencias).toEqual([]);
  });

  test("'como nova' só vale depois que o serviço recusou", async () => {
    const { relogio, aparelho } = cenario();
    const mac = aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "Parada");
    relogio.avancar(61 * DIA);
    await mac.motor.sincronizar();

    await expect(
      mac.motor.resolver(tarefa, { tipo: "enviar_como_nova", visto: null }),
    ).rejects.toThrow("recusar");
  });

  test("valor recusado pela regra: a correção mantém o identificador da tarefa", async () => {
    const { servidor, aparelho } = cenario();
    const mac = aparelho("conta-a");
    const { entityId } = await mac.motor.registrar({
      command: "criarTarefa",
      changes: tarefaNova("x".repeat(201)),
    });
    await mac.motor.sincronizar();

    await enviarAMinha(mac, entityId, { title: "Curto" });
    await mac.motor.sincronizar();

    expect(servidor.registros("conta-a")).toMatchObject([
      { entity_id: entityId, fields: { title: "Curto" } },
    ]);
  });
});

describe("correção sem onde gravar", () => {
  test("o registro foi excluído em outro lugar: a correção fica no rascunho, à vista", async () => {
    const { aparelho } = cenario();
    const mac = aparelho("conta-a");
    const web = aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "Original");
    await mac.motor.sincronizar();
    await editar(mac, tarefa, { title: "x".repeat(201) });
    await mac.motor.sincronizar();
    await web.motor.sincronizar();
    await excluir(web, tarefa);
    await web.motor.sincronizar();
    await mac.motor.sincronizar();

    await enviarAMinha(mac, tarefa, { title: "Corrigido" });

    const { pendencias } = await mac.motor.visao();
    expect(pendencias.map((p) => [p.estado, p.changes.title?.next])).toContainEqual([
      "rascunho",
      "Corrigido",
    ]);
  });

  test("a cadeia termina em exclusão: a correção fica no rascunho e a exclusão vale", async () => {
    const { aparelho, servidor } = cenario();
    const mac = aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "Original");
    await mac.motor.sincronizar();
    await editar(mac, tarefa, { title: "x".repeat(201) });
    await excluir(mac, tarefa);
    await mac.motor.sincronizar();

    await enviarAMinha(mac, tarefa, { title: "Corrigido" });
    await mac.motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual([]);
    const { pendencias } = await mac.motor.visao();
    expect(pendencias.map((p) => [p.estado, p.changes.title?.next])).toContainEqual([
      "rascunho",
      "Corrigido",
    ]);
  });
});

describe("depois que o servidor apagou o recibo", () => {
  test.each(["criação", "edição"])("%s sem resposta: enviar não aplica de novo", async (tipo) => {
    const mundo = cenario();
    const mac = mundo.aparelho("conta-a");
    let tarefa = "";
    if (tipo === "edição") tarefa = await criarTarefa(mac, "Base");
    await mac.motor.sincronizar();

    mac.rede.perderEnvios = 1;
    if (tipo === "edição") await editar(mac, tarefa, { title: "Meu texto" });
    else {
      const changes = tarefaNova("Meu texto");
      tarefa = (await mac.motor.registrar({ command: "criarTarefa", changes })).entityId;
    }
    await mac.motor.sincronizar();
    const aplicadas = mundo.servidor.efeitos("conta-a");

    mundo.relogio.avancar(95 * DIA);
    mundo.servidor.limpar();
    await mac.motor.sincronizar();
    expect((await mac.motor.visao()).pendencias).toMatchObject([{ estado: "conferir" }]);
    await enviarAMinha(mac, tarefa);
    await mac.motor.sincronizar();

    expect(mundo.servidor.efeitos("conta-a")).toEqual(aplicadas);
    expect((await mac.motor.visao()).pendencias).toEqual([]);
    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Meu texto"]);
  });
});
