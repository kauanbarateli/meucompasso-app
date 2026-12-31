/** O serviço que fica: sessão, sinais, prazo para sair e ambiente. Os ajudantes e o que é de mentira: `instalacao-de-mentira.ts`. */
// @vitest-environment node
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  chamadas,
  dados,
  encurtarEsperaDoEncerrar,
  falharNaTroca,
  instalacaoDeMentira,
  instalada,
  ler,
  noAr,
  noRecibo,
  pasta,
  provocar,
  rodar,
  semPortas,
  travas,
  vivos,
} from "./instalacao-de-mentira.ts";

travas(() => {
  it("um serviço da versão instalada que o recibo não conhece sai antes de outro subir", () => {
    instalada();
    execFileSync("/usr/bin/plutil", [
      "-replace",
      "processo",
      "-string",
      "",
      join(dados, "recibo.plist"),
    ]);

    const saida = rodar("abrir.sh");

    expect(saida.status, saida.stderr).toBe(0);
    expect(vivos()).toEqual([noRecibo("processo")]);
  });

  it("o serviço fica em sessão própria: Ctrl-C e o Terminal fechado não o alcançam", () => {
    const { processo } = instalada();

    const grupo = execFileSync("/bin/ps", ["-o", "pgid=", "-p", processo], { encoding: "utf8" });

    expect(grupo.trim()).toBe(processo);
  });

  it.each(["TERM", "INT", "HUP"] as const)(
    "o serviço religado depois de uma falha obedece a %s: não herda os sinais ignorados",
    async (sinal) => {
      instalada();
      falharNaTroca();
      expect(rodar("instalar.sh", semPortas).status).not.toBe(0);
      const religado = noRecibo("processo");
      expect(noAr(religado)).toBe(true);

      process.kill(Number(religado), `SIG${sinal}`);

      await vi.waitFor(() => expect(noAr(religado)).toBe(false), { timeout: 3000 });
    },
  );

  // A prova, dentro do instalar, espera encurtado; o remover espera os dez segundos de verdade.
  it("um serviço que ignora TERM não prende ninguém: depois de dez segundos, KILL", {
    timeout: 90_000,
  }, () => {
    instalacaoDeMentira();
    provocar("surdo");
    const esperarDeVerdade = encurtarEsperaDoEncerrar();
    expect(rodar("instalar.sh", semPortas).status).toBe(0);
    esperarDeVerdade();
    const processo = noRecibo("processo");
    const antes = Date.now();

    const saida = rodar("remover.sh");

    expect(saida.status, saida.stderr).toBe(0);
    expect(noAr(processo)).toBe(false);
    expect(Date.now() - antes).toBeGreaterThan(9000);
  });

  it("compila e serve com a telemetria do Next desligada", () => {
    instalada();

    expect(chamadas()).toContain("telemetria na compilação: 1");
    expect(ler(join(pasta, "subidas")).map((linha) => linha.split(" ")[1])).toEqual(["1", "1"]);
  });
});
