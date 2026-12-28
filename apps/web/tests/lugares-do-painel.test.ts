/** Dois blocos no mesmo lugar derrubam o Painel inteiro: o registro não pode repetir lugar. */
import { expect, it } from "vitest";
import { BLOCOS } from "../telas/painel.ts";

it("cada bloco do Painel da web tem o seu lugar", () => {
  const lugares = BLOCOS.map(({ lugar }) => `${lugar.coluna}:${lugar.ordem}`);
  expect(lugares).toEqual([...new Set(lugares)]);
});

it("a fábrica acompanha as três primeiras linhas do quadro", async () => {
  const { visaoGeral } = await import("@app/painel/dominio");
  const perfil = visaoGeral(BLOCOS);
  expect(perfil.blocos.map((bloco) => bloco.id)).toEqual([
    "tarefas",
    "agenda",
    "financas",
    "leitura-atual",
    "projetos",
    "habitos",
    "drive",
    "orcamento",
  ]);
});

it("mudanças na fábrica não reordenam um perfil já escolhido", async () => {
  const { blocosVisiveis, moverBloco, visaoGeral } = await import("@app/painel/dominio");
  const escolhido = moverBloco(visaoGeral(BLOCOS), BLOCOS, "agenda", "subir");
  const novaFabrica = BLOCOS.map((bloco) =>
    bloco.id === "drive" ? { ...bloco, lugar: { ...bloco.lugar, ordem: 9 } } : bloco,
  );
  expect(blocosVisiveis(escolhido, novaFabrica).map((bloco) => bloco.id)).toEqual(
    escolhido.blocos.map((bloco) => bloco.id),
  );
  expect(escolhido.blocos.slice(0, 2).map((bloco) => bloco.id)).toEqual(["agenda", "tarefas"]);
});
