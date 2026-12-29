import { armazemEmMemoria, transporteEmMemoria } from "@app/sync/memoria";
import { type Armazem, criarMotor, type Motor } from "@app/sync/motor";
import { describe, expect, test } from "vitest";
import {
  CATALOGO,
  cenario,
  criarTarefa,
  editar,
  enviarAMinha,
  excluir,
  geradorRepetivel,
  tarefaNova,
  titulosNoServidor,
} from "./apoio.ts";

describe("casos achados na revisão do próprio motor", () => {
  test("escolher a minha resolve em uma rodada mesmo sem a busca seguinte", async () => {
    const { servidor, relogio, aparelho } = cenario();
    const web = aparelho("conta-a");
    const tarefa = await criarTarefa(web, "Proposta");
    await web.motor.sincronizar();

    const direto = transporteEmMemoria(servidor, servidor.abrirSessao("conta-a"), "conta-a");
    let cairNoRecibo = false;
    let semRede = false;
    const mac = criarMotor({
      armazem: armazemEmMemoria("conta-a"),
      transporte: {
        titular: "conta-a",
        enviar: async (pedido) => {
          const resposta = await direto.enviar(pedido);
          semRede = cairNoRecibo;
          return resposta;
        },
        receber: async (pedido) => {
          if (semRede) throw new Error("sem rede");
          return direto.receber(pedido);
        },
      },
      relogio,
      ids: geradorRepetivel(relogio, 5),
      catalogo: CATALOGO,
    });
    await mac.sincronizar();
    await editar(web, tarefa, { title: "Da web" });
    await web.motor.sincronizar();
    // A cópia do Mac ainda diz "Proposta" quando ele pede, e a resposta chega só até o recibo.
    await editar(mac, tarefa, { title: "Do Mac" });
    const direitoDeConflito = direto.receber;
    let primeira = true;
    direto.receber = async (pedido) => {
      if (!primeira) return direitoDeConflito(pedido);
      primeira = false;
      return {
        contract: "sync/v1",
        request_id: pedido.request_id,
        status: "ok",
        server_time: relogio.agora(),
        epoch: "1",
        snapshot: false,
        changes: [],
        cursor: pedido.cursor ?? "1:0",
        has_more: false,
      };
    };
    cairNoRecibo = true;
    await mac.sincronizar();
    expect((await mac.visao()).pendencias).toMatchObject([{ estado: "conflito" }]);

    await enviarAMinha(mac, tarefa);
    cairNoRecibo = false;
    semRede = false;
    await mac.sincronizar();

    expect((await mac.visao()).pendencias).toEqual([]);
    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Do Mac"]);
  });

  test("descartar o rascunho não leva junto uma edição feita depois", async () => {
    const { servidor, aparelho } = cenario();
    const mac = aparelho("conta-a");
    const web = aparelho("conta-a");
    const tarefa = await criarTarefa(mac, "Proposta");
    await mac.motor.sincronizar();
    const antesDaExclusao = servidor.copiar();
    await web.motor.sincronizar();
    await excluir(web, tarefa);
    await web.motor.sincronizar();
    await editar(mac, tarefa, { title: "Rascunho" });
    await mac.motor.sincronizar();
    // A restauração traz o registro de volta, e o rascunho dele continua guardado.
    servidor.restaurar(antesDaExclusao);
    await mac.motor.sincronizar();
    mac.rede.fora = true;
    await editar(mac, tarefa, { description: "feita" });

    await mac.motor.resolver(tarefa, { tipo: "descartar" });
    mac.rede.fora = false;
    await mac.motor.sincronizar();

    expect(servidor.registros("conta-a")).toMatchObject([{ fields: { description: "feita" } }]);
    expect((await mac.motor.visao()).pendencias).toEqual([]);
  });

  test("o que for gravado no fim de uma rodada sai na mesma chamada", async () => {
    const { servidor, relogio } = cenario();
    const base = armazemEmMemoria("conta-a");
    let motor: Motor | null = null;
    let gravarNoFim = true;
    const armazem: Armazem = {
      titular: base.titular,
      async transacao(trabalho) {
        const resultado = await base.transacao(trabalho);
        // A gravação que devolve um lote sem comandos é a que não achou o que enviar.
        const lote = resultado as { commands?: unknown[] } | undefined;
        if (gravarNoFim && lote?.commands?.length === 0) {
          gravarNoFim = false;
          await motor?.registrar({
            command: "criarTarefa",
            changes: tarefaNova("No fim"),
          });
          void motor?.sincronizar();
        }
        return resultado;
      },
    };
    motor = criarMotor({
      armazem,
      transporte: transporteEmMemoria(servidor, servidor.abrirSessao("conta-a"), "conta-a"),
      relogio,
      ids: geradorRepetivel(relogio, 6),
      catalogo: CATALOGO,
    });

    await motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["No fim"]);
  });
});
