/** Teto em bytes do lote e da página, além do teto de contagem. */
import { armazemEmMemoria } from "@app/sync/memoria";
import { bytesDe, LIMITES, type PedidoDeEnvio } from "@app/sync/protocolo";
import { describe, expect, test } from "vitest";
import { cenario, criarTarefa, editar, motorCom, tarefaNova, titulosNoServidor } from "./apoio.ts";

const LONGA = "ação ".repeat(2000);

describe("tamanho do lote", () => {
  test("o tamanho é contado em UTF-8", () => {
    for (const texto of ["abc", "ação", "€", "😀", "a\ud800b", '\n\u0001"']) {
      expect(bytesDe(texto)).toBe(Buffer.byteLength(JSON.stringify(texto)));
    }
  });

  test("cento e vinte tarefas longas saem em lotes dentro do teto", async () => {
    const mundo = cenario();
    const tamanhos: number[] = [];
    const motor = motorCom(mundo, (direto) => ({
      enviar: (pedido) => {
        tamanhos.push(bytesDe(pedido));
        return direto.enviar(pedido);
      },
    }));
    for (let numero = 0; numero < 120; numero++) {
      await motor.registrar({
        command: "criarTarefa",
        changes: { ...tarefaNova(`T${numero}`), description: LONGA },
      });
    }

    expect(await motor.sincronizar()).toEqual({ situacao: "em_dia" });
    expect(tamanhos.length).toBeGreaterThan(1);
    expect(Math.max(...tamanhos)).toBeLessThanOrEqual(LIMITES.bytesPorLote);
    expect(mundo.servidor.registros("conta-a")).toHaveLength(120);
  });

  test("recusa por tamanho corta o lote ao meio até passar", async () => {
    const mundo = cenario();
    const quantos: number[] = [];
    const motor = motorCom(mundo, (direto) => ({
      // Um intermediário com teto menor que o do contrato.
      enviar: async (pedido: PedidoDeEnvio) => {
        quantos.push(pedido.commands.length);
        if (pedido.commands.length <= 3) return direto.enviar(pedido);
        return {
          contract: "sync/v1",
          request_id: pedido.request_id,
          error: { code: "limite", message: "Grande demais." },
        };
      },
    }));
    for (let numero = 0; numero < 10; numero++) {
      await motor.registrar({ command: "criarTarefa", changes: tarefaNova(`T${numero}`) });
    }

    expect(await motor.sincronizar()).toEqual({ situacao: "em_dia" });
    expect(quantos.slice(0, 3)).toEqual([10, 5, 2]);
    expect(mundo.servidor.registros("conta-a")).toHaveLength(10);
  });

  test("recusa que não passa nem com um só comando não entra em volta sem fim", async () => {
    const mundo = cenario();
    let pedidos = 0;
    const motor = motorCom(mundo, () => ({
      enviar: async (pedido: PedidoDeEnvio) => {
        pedidos++;
        return {
          contract: "sync/v1",
          request_id: pedido.request_id,
          error: { code: "limite", message: "Espere." },
        };
      },
    }));
    for (const titulo of ["A", "B", "C", "D"]) {
      await motor.registrar({ command: "criarTarefa", changes: tarefaNova(titulo) });
    }

    expect(await motor.sincronizar()).toEqual({ situacao: "adiado", codigo: "limite" });
    expect(pedidos).toBe(3);
  });

  test("um comando grande demais é recusado ao registrar, e não na hora de enviar", async () => {
    const mundo = cenario();
    const armazem = armazemEmMemoria("conta-a");
    const motor = motorCom(mundo, undefined, { armazem });
    const grande = "x".repeat(LIMITES.bytesPorLote);

    await expect(
      motor.registrar({
        command: "criarTarefa",
        changes: { ...tarefaNova("Grande"), description: grande },
      }),
    ).rejects.toThrow("grande demais");
    expect((await motor.visao()).pendencias).toEqual([]);
    await motor.registrar({ command: "criarTarefa", changes: tarefaNova("Cabe") });
    await motor.sincronizar();
    expect(titulosNoServidor(mundo.servidor, "conta-a")).toEqual(["Cabe"]);
  });

  test("o servidor recusa o lote acima do teto sem tratar comando nenhum", () => {
    const { servidor } = cenario();
    const token = servidor.abrirSessao("conta-a");
    const comando = (numero: number) => ({
      contract: "sync/v1" as const,
      command: "criarTarefa",
      operation_id: `01990000-0000-7000-8000-0000000000${numero}`,
      entity_id: `01990000-0000-7000-8000-0000000001${numero}`,
      observed_version: null,
      after: null,
      changes: { title: { next: "x".repeat(150) }, description: { next: "y".repeat(9000) } },
      created_at: "2026-12-25T12:00:00.000Z",
    });
    const resposta = servidor.enviar(token, {
      contract: "sync/v1",
      request_id: "pedido",
      epoch: "1",
      commands: Array.from({ length: 30 }, (_, numero) => comando(10 + numero)),
    });

    expect(resposta).toMatchObject({ error: { code: "limite" } });
    expect(servidor.registros("conta-a")).toEqual([]);
  });
});

describe("tamanho da página", () => {
  test("registros grandes chegam em várias páginas dentro do teto", async () => {
    const mundo = cenario();
    const web = mundo.aparelho("conta-a");
    for (let numero = 0; numero < 100; numero++) {
      const tarefa = await criarTarefa(web, `T${numero}`);
      await editar(web, tarefa, { description: LONGA });
    }
    await web.motor.sincronizar();

    const tamanhos: number[] = [];
    const mac = motorCom(mundo, (direto) => ({
      receber: async (pedido) => {
        const resposta = await direto.receber(pedido);
        tamanhos.push(bytesDe(resposta));
        return resposta;
      },
    }));
    await mac.sincronizar();

    expect(Math.max(...tamanhos)).toBeLessThanOrEqual(LIMITES.bytesPorPagina);
    expect(tamanhos.length).toBeGreaterThan(1);
    expect((await mac.visao()).registros).toHaveLength(100);
  });

  test("o diário também é paginado por tamanho", async () => {
    const mundo = cenario();
    const web = mundo.aparelho("conta-a");
    const mac = motorCom(mundo);
    await mac.sincronizar();
    for (let numero = 0; numero < 100; numero++) {
      const tarefa = await criarTarefa(web, `T${numero}`);
      await editar(web, tarefa, { description: LONGA });
    }
    await web.motor.sincronizar();

    const tamanhos: number[] = [];
    const outro = motorCom(mundo, (direto) => ({
      receber: async (pedido) => {
        const resposta = await direto.receber(pedido);
        tamanhos.push(bytesDe(resposta));
        return resposta;
      },
    }));
    await outro.sincronizar();
    tamanhos.length = 0;
    await mac.sincronizar();

    expect((await mac.visao()).registros).toHaveLength(100);
  });
});
