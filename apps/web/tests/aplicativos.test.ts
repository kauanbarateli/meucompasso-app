import type { AcessoDaOperacao } from "@app/servidor/modulo";
import { expect, it } from "vitest";
import { CAPACIDADES_DOS_APLICATIVOS } from "../servidor/aplicativos.ts";
import { MODULOS } from "../servidor/montagem.ts";

it("o app do Mac só pede capacidade que algum módulo confere, cada uma com o seu texto", () => {
  const conferidas = new Set(
    MODULOS.flatMap((modulo) =>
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
