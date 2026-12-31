/** Dois blocos no mesmo lugar derrubam o Painel inteiro: o registro não pode repetir lugar. */
import { expect, it } from "vitest";
import { BLOCOS } from "../pacote/painel.tsx";

it("cada bloco do Painel do Mac tem o seu lugar", () => {
  const lugares = BLOCOS.map(({ lugar }) => `${lugar.coluna}:${lugar.ordem}`);
  expect(lugares).toEqual([...new Set(lugares)]);
});
