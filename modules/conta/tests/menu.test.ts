import { describe, expect, it } from "vitest";
import { preferenciaDoMenuDoServico } from "../contrato.ts";
import {
  destinosDoGrupo,
  destinosDoMenu,
  destinosVisiveis,
  formatosDoMenu,
  gruposDoMenu,
  PREFERENCIA_INICIAL_DO_MENU,
} from "../dominio.ts";

describe("preferência de menu", () => {
  it("sem escolha vale a Cápsula, e o padrão cabe no contrato", () => {
    expect(PREFERENCIA_INICIAL_DO_MENU.format).toBe("capsula");
    expect(preferenciaDoMenuDoServico.parse(PREFERENCIA_INICIAL_DO_MENU)).toEqual(
      PREFERENCIA_INICIAL_DO_MENU,
    );
  });

  // Os códigos ficam gravados na conta: mudar uma lista pede migração e a tela junto.
  it("guarda os códigos de sempre", () => {
    expect(formatosDoMenu).toEqual(["indice", "capsula", "veleiro", "borda"]);
    expect(destinosDoMenu).toEqual([
      "painel",
      "tarefas",
      "agenda",
      "habitos",
      "projetos",
      "notas",
      "drive",
      "reunioes",
      "biblioteca",
      "estudos",
      "financas",
      "cofre",
      "capturas",
      "ajustes",
    ]);
    expect(gruposDoMenu).toEqual(["meu_dia", "trabalho", "pessoal"]);
  });

  it("põe cada destino em um grupo só, menos Capturas e Ajustes", () => {
    const agrupados = gruposDoMenu.flatMap((grupo) => destinosDoGrupo[grupo]);
    expect([...agrupados, "capturas", "ajustes"].sort()).toEqual([...destinosDoMenu].sort());
  });

  it("pula a área fora do menu sem mudar a ordem escolhida", () => {
    const atalhos = ["drive", "agenda", "capturas", "painel", "ajustes"] as const;
    // Os nomes de fora são os dos módulos: o Drive é `arquivos`, as Capturas são `captura`.
    expect(destinosVisiveis(atalhos, new Set(["arquivos", "captura"]))).toEqual([
      "agenda",
      "painel",
      "ajustes",
    ]);
    expect(atalhos).toEqual(["drive", "agenda", "capturas", "painel", "ajustes"]);
  });
});
