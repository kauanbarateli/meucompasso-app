import { criarClickupNoServidor } from "@app/clickup/servidor";
import type { AcessoDaOperacao } from "@app/servidor/modulo";
import { expect, it } from "vitest";
import { CAPACIDADES_DOS_APLICATIVOS } from "../servidor/aplicativos.ts";
import { comConfigurados, MODULOS } from "../servidor/montagem.ts";

// Declarar as portas não chama os provedores; a montagem real também as habilita.
const nada = {} as never;
const registro = comConfigurados(MODULOS, [
  criarClickupNoServidor(async () => [], {
    portas: nada,
    ids: nada,
    transportar: nada,
    alteracao: nada,
  }),
]);

it("o app do Mac só pede capacidade que algum módulo confere, cada uma com o seu texto", () => {
  const conferidas = new Set(
    registro.flatMap((modulo) =>
      [...Object.values(modulo.comandos), ...Object.values(modulo.consultas)].map(
        (porta: AcessoDaOperacao) =>
          porta.soNoAplicativo ? porta.capacidadeDoAplicativo : porta.capacidade,
      ),
    ),
  );

  expect(CAPACIDADES_DOS_APLICATIVOS.length).toBeGreaterThan(0);
  for (const { nome, texto } of CAPACIDADES_DOS_APLICATIVOS) {
    expect(conferidas, nome).toContain(nome);
    expect(texto).not.toBe("");
  }
});
