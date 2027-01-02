/** Recusas sem recibo: nenhuma segura os outros para sempre nem fica escondida. */
import type { Comando, PedidoDeEnvio, RespostaDeEnvio } from "@app/sync/protocolo";
import { describe, expect, test } from "vitest";
import {
  cenario,
  editar,
  enviarAMinha,
  excluir,
  motorCom,
  tarefaNova,
  tela,
  titulosNoServidor,
} from "./apoio.ts";

/** Um servidor em que os comandos que `recusar` escolher voltam sem recibo, com o código dado. */
function recusando(code: string, recusar: (comando: Comando) => boolean) {
  const mundo = cenario();
  const motor = motorCom(mundo, (direto) => ({
    enviar: async (pedido: PedidoDeEnvio): Promise<RespostaDeEnvio> => {
      const aceitos = pedido.commands.filter((comando) => !recusar(comando));
      const resposta = await direto.enviar({ ...pedido, commands: aceitos });
      if ("error" in resposta) return resposta;
      const recusados = pedido.commands.filter(recusar).map((comando) => ({
        operation_id: comando.operation_id,
        error: { code, message: "Recusado." },
      }));
      return { ...resposta, results: [...recusados, ...resposta.results] };
    },
  }));
  return { mundo, motor };
}

const comecaCom = (texto: string) => (comando: Comando) =>
  String(comando.changes.title?.next).startsWith(texto);

describe("módulo desativado", () => {
  test("cem comandos parados na frente não seguram os dos outros", async () => {
    let desligado = true;
    const { mundo, motor } = recusando(
      "modulo_desativado",
      (comando) => desligado && comecaCom("Desligado")(comando),
    );
    for (let numero = 0; numero < 101; numero++) {
      await motor.registrar({ command: "criarTarefa", changes: tarefaNova(`Desligado ${numero}`) });
    }
    await motor.registrar({ command: "criarTarefa", changes: tarefaNova("Tarefa comum") });

    expect(await motor.sincronizar()).toEqual({
      situacao: "adiado",
      codigo: "modulo_desativado",
    });
    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Tarefa comum"]);
    expect((await motor.visao()).pendencias.every((p) => p.estado === "pendente")).toBe(true);

    desligado = false;
    expect(await motor.sincronizar()).toEqual({ situacao: "em_dia" });
    expect(mundo.servidor.registros("conta-a")).toHaveLength(102);
  });

  test("o que se apoia no comando parado espera junto, na ordem", async () => {
    let desligado = true;
    const { mundo, motor } = recusando(
      "modulo_desativado",
      (comando) => desligado && comando.command === "criarTarefa",
    );
    const { entityId } = await motor.registrar({
      command: "criarTarefa",
      changes: tarefaNova("Antes"),
    });
    await editar(motor, entityId, { title: "Depois" });
    await motor.sincronizar();
    expect((await motor.visao()).pendencias.map((p) => p.estado)).toEqual(["pendente", "pendente"]);
    desligado = false;
    await motor.sincronizar();
    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Depois"]);
  });
});

describe("invalido sem recibo", () => {
  test("vira precisa de atenção, com a mensagem, e a pessoa decide", async () => {
    let recusar = true;
    const { mundo, motor } = recusando(
      "invalido",
      (comando) => recusar && comando.command === "criarTarefa",
    );
    const { entityId } = await motor.registrar({
      command: "criarTarefa",
      changes: tarefaNova("Recusada"),
    });
    await editar(motor, entityId, { description: "Escrita depois" });

    expect(await motor.sincronizar()).toEqual({ situacao: "em_dia" });
    const visao = await motor.visao();
    expect(visao.registros).toMatchObject([
      { fields: { title: "Recusada" }, situacao: "precisa_de_atencao" },
    ]);
    expect(visao.pendencias).toMatchObject([
      { estado: "atencao", recusa: { code: "invalido", message: "Recusado." } },
      { estado: "pendente" },
    ]);

    recusar = false;
    await enviarAMinha(motor, entityId);
    await motor.sincronizar();

    expect(mundo.servidor.registros("conta-a")).toMatchObject([
      { fields: { title: "Recusada", description: "Escrita depois" } },
    ]);
    // Sem recibo nada aconteceu: sai a mesma operação.
    expect(mundo.servidor.efeitos("conta-a")[0]).toBe(visao.pendencias[0]?.operationId);
  });

  test("o pedido inteiro recusado por causa de um comando isola esse comando", async () => {
    const mundo = cenario();
    const motor = motorCom(mundo, (direto) => ({
      enviar: async (pedido: PedidoDeEnvio) => {
        if (!pedido.commands.some(comecaCom("Torta"))) return direto.enviar(pedido);
        return {
          contract: "sync/v1",
          request_id: pedido.request_id,
          error: { code: "invalido", message: "Fora do formato." },
        };
      },
    }));
    for (const titulo of ["A", "B", "Torta", "C", "D"]) {
      await motor.registrar({ command: "criarTarefa", changes: tarefaNova(titulo) });
    }
    await motor.sincronizar();

    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["A", "B", "C", "D"]);
    expect((await motor.visao()).pendencias).toMatchObject([{ estado: "atencao" }]);
  });
});

describe("envio parado", () => {
  const cemNaFrente = async (motor: ReturnType<typeof recusando>["motor"]) => {
    for (let numero = 0; numero < 100; numero++) {
      await motor.registrar({ command: "criarTarefa", changes: tarefaNova(`Preso ${numero}`) });
    }
    await motor.registrar({ command: "criarTarefa", changes: tarefaNova("Tarefa comum") });
  };
  const situacoes = async (motor: ReturnType<typeof recusando>["motor"]) => {
    const { registros, pendencias } = await motor.visao();
    return {
      registros: [...new Set(registros.map((r) => r.situacao))].sort(),
      porque: [...new Set(pendencias.flatMap((p) => (p.recusa ? [p.recusa.code] : [])))],
    };
  };

  test.each(["sem_permissao", "indisponivel", "codigo_que_ainda_nao_existe"])(
    "recusa de comando %s não segura os outros, e a tela sabe o motivo",
    async (code) => {
      const { mundo, motor } = recusando(code, comecaCom("Preso"));
      await cemNaFrente(motor);
      expect(await motor.sincronizar()).toEqual({ situacao: "adiado", codigo: code });
      expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Tarefa comum"]);
      expect(await situacoes(motor)).toEqual({
        registros: ["em_dia", "envio_parado"],
        porque: [code],
      });
    },
  );

  test("limite para o envio inteiro, sem insistir, e a tela sabe", async () => {
    let pedidos = 0;
    const { mundo, motor } = recusando("limite", (comando) => {
      pedidos++;
      return comecaCom("Preso")(comando);
    });
    await cemNaFrente(motor);
    expect(await motor.sincronizar()).toEqual({ situacao: "adiado", codigo: "limite" });
    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual([]);
    // Uma passada pelo lote: a recusa e o filtro dela.
    expect(pedidos).toBe(200);
    expect((await situacoes(motor)).porque).toEqual(["limite"]);
  });

  test("o prazo sem contato do Mac pausa o envio e não recusa a pendência", async () => {
    const mundo = cenario();
    const motor = motorCom(mundo, () => ({
      enviar: async (pedido: PedidoDeEnvio): Promise<RespostaDeEnvio> => ({
        contract: "sync/v1",
        request_id: pedido.request_id,
        error: { code: "sem_contato", message: "Conecte à internet para continuar." },
      }),
    }));
    await motor.registrar({ command: "criarTarefa", changes: tarefaNova("Uma") });

    expect(await motor.sincronizar()).toEqual({ situacao: "pausado", codigo: "sem_contato" });
    expect(await situacoes(motor)).toEqual({
      registros: ["envio_parado"],
      porque: ["sem_contato"],
    });
  });

  test.each(["indisponivel", "sem_permissao", "sem_sessao", "conta_suspensa"])(
    "recusa do pedido inteiro %s aparece na pendência, e some quando o envio passa",
    async (code) => {
      const mundo = cenario();
      let recusar = true;
      const motor = motorCom(mundo, (direto) => ({
        enviar: async (pedido: PedidoDeEnvio): Promise<RespostaDeEnvio> =>
          recusar
            ? {
                contract: "sync/v1",
                request_id: pedido.request_id,
                error: { code, message: "Não." },
              }
            : direto.enviar(pedido),
      }));
      await motor.registrar({ command: "criarTarefa", changes: tarefaNova("Uma") });
      await motor.sincronizar();
      expect(await situacoes(motor)).toEqual({ registros: ["envio_parado"], porque: [code] });
      recusar = false;
      await motor.sincronizar();
      expect(await situacoes(motor)).toEqual({ registros: ["em_dia"], porque: [] });
    },
  );
});

/** A exceção de "o que segura o quê", escrita em `LOTES.md`. */
describe("edição recusada e exclusão por tela antiga no mesmo lote", () => {
  test.each(["modulo_desativado", "sem_permissao", "indisponivel", "limite"])(
    "%s: a exclusão é aplicada, e a edição vira rascunho com o texto",
    async (code) => {
      let recusa = true;
      const { mundo, motor } = recusando(code, (comando) => recusa && comecaCom("Edição")(comando));
      const { entityId } = await motor.registrar({
        command: "criarTarefa",
        changes: tarefaNova("Original"),
      });
      await motor.sincronizar();
      // A janela da exclusão fica aberta desde antes da edição.
      const naTela = await tela(motor, entityId);
      await editar(motor, entityId, { title: "Edição" });
      await excluir(motor, entityId, naTela);

      await motor.sincronizar();
      expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual([]);

      recusa = false;
      await motor.sincronizar();
      expect((await motor.visao()).pendencias).toMatchObject([
        { estado: "rascunho", changes: { title: { next: "Edição" } } },
      ]);
    },
  );
});
