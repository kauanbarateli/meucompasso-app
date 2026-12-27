/** A vida de uma temporária diante de sinais, sem processo nem CLI. */
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { setImmediate as respirar } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { createVitest } from "vitest/node";
import { comTemporaria } from "../execucao.ts";
import { semTratarSinais } from "../suites.ts";
import type { Temporaria } from "../temporaria.ts";

function montar() {
  const sinais = new EventEmitter();
  const feito: string[] = [];
  const temporaria = {
    nome: "pr-03-x",
    apagar: async () => {
      feito.push("apagar");
    },
  } as Temporaria;
  const fontes = {
    sinais,
    dizer: () => {},
    aoInterromper: () => {
      feito.push("interrompido");
    },
  };
  const trabalhar = async () => {
    feito.push("trabalho");
  };
  const tratados = () => ["SIGINT", "SIGTERM", "SIGHUP"].map((s) => sinais.listenerCount(s));
  return { sinais, feito, temporaria, fontes, trabalhar, tratados };
}

describe("comTemporaria", () => {
  it("trata os sinais antes de pedir a criação, e larga no fim", async () => {
    const { temporaria, fontes, trabalhar, tratados, feito } = montar();
    let noPedido: number[] = [];

    const resultado = await comTemporaria(
      async () => {
        noPedido = tratados();
        return temporaria;
      },
      trabalhar,
      fontes,
    );

    expect(noPedido).toEqual([1, 1, 1]);
    expect(tratados()).toEqual([0, 0, 0]);
    expect(feito).toEqual(["trabalho", "apagar"]);
    expect(resultado).toEqual({ interrompido: false });
  });

  it.each(["SIGINT", "SIGTERM", "SIGHUP"])(
    "com %s durante a criação, apaga sem trabalhar",
    async (sinal) => {
      const { sinais, temporaria, fontes, trabalhar, feito } = montar();

      const resultado = await comTemporaria(
        async () => {
          sinais.emit(sinal);
          return temporaria;
        },
        trabalhar,
        fontes,
      );

      expect(feito).toEqual(["interrompido", "apagar"]);
      expect(resultado).toEqual({ interrompido: true });
    },
  );

  it("com sinal durante o trabalho, apaga sem esperar ele acabar", async () => {
    const { sinais, temporaria, fontes, feito } = montar();

    const resultado = await comTemporaria(
      async () => temporaria,
      () => {
        queueMicrotask(() => sinais.emit("SIGINT"));
        return new Promise(() => {});
      },
      fontes,
    );

    expect(feito).toEqual(["interrompido", "apagar"]);
    expect(resultado).toEqual({ interrompido: true });
  });

  it("segue tratando o sinal enquanto apaga: o segundo Ctrl-C não mata a limpeza", async () => {
    const { sinais, temporaria, fontes, tratados } = montar();
    let durante: number[] = [];
    temporaria.apagar = async () => {
      sinais.emit("SIGINT");
      await respirar();
      durante = tratados();
    };

    await comTemporaria(
      async () => temporaria,
      async () => {},
      fontes,
    );

    expect(durante).toEqual([1, 1, 1]);
  });

  it("apaga também quando o trabalho falha, e devolve a falha", async () => {
    const { temporaria, fontes, feito } = montar();

    const tentativa = comTemporaria(
      async () => temporaria,
      async () => {
        throw new Error("quebrou");
      },
      fontes,
    );

    await expect(tentativa).rejects.toThrow("quebrou");
    expect(feito).toEqual(["apagar"]);
  });
});

it("o Vitest das suítes não fica com o Ctrl-C do comando", { timeout: 30_000 }, async () => {
  const pasta = mkdtempSync(join(tmpdir(), "pr-03-vitest-"));
  const nulo = new Writable({ write: (_parte, _codificacao, pronto) => pronto() });
  const contar = () => ["SIGINT", "SIGTERM"].map((sinal) => process.listenerCount(sinal));
  const antes = contar();

  const vitest = await semTratarSinais(() =>
    createVitest(
      "test",
      { config: false, watch: false, root: pasta },
      { envDir: false },
      { stdout: nulo, stderr: nulo },
    ),
  );

  try {
    expect(contar()).toEqual(antes);
  } finally {
    await vitest.close();
    rmSync(pasta, { recursive: true, force: true });
  }
});
