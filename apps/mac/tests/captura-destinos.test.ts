import { expect, it } from "vitest";
import { DESTINOS_NA_TELA } from "../../web/telas/destinos-na-tela.ts";
import { DESTINOS_DA_CAPTURA } from "../pacote/destinos-da-captura.ts";

const comparavel = (destinos: typeof DESTINOS_DA_CAPTURA) =>
  destinos.map((destino) => ({
    ...destino,
    campos: destino.campos.map(({ inicial, ...campo }) => ({
      ...campo,
      inicial: inicial?.("Primeira linha\nsegunda"),
    })),
  }));

it("o app e a Web apresentam os mesmos destinos da captura", () => {
  expect(comparavel(DESTINOS_DA_CAPTURA)).toEqual(comparavel(DESTINOS_NA_TELA));
});
