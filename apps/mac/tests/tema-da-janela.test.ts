import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { criarAvisoDeTema } from "../pacote/tema-da-janela.ts";

const exemplos = JSON.parse(
  readFileSync(
    new URL("../../../contracts/ponte-mac/v1/tema.exemplos.json", import.meta.url),
    "utf8",
  ),
) as { temas: string[] };

it("informa o tema do sistema, Claro e Grafite sem repetir o tema atual", () => {
  const postMessage = vi.fn();
  const avisar = criarAvisoDeTema({ postMessage });
  avisar(undefined);
  avisar("claro");
  avisar("grafite");
  avisar("grafite");
  avisar(undefined);
  const esperado = [...exemplos.temas, exemplos.temas[0]].map((tema) => [tema]);
  expect(postMessage.mock.calls).toEqual(esperado);
});
