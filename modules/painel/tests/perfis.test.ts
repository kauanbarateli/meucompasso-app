import { describe, expect, it } from "vitest";
import { mudancaDoPainel } from "../contrato.ts";
import {
  alterarBloco,
  blocosDeAreasAtivas,
  blocosVisiveis,
  criarPerfil,
  excluirPerfil,
  ID_DO_DESENHO_NOVO,
  moverBloco,
  opcoesDosBlocos,
  perfilDeModelo,
  renomearPerfil,
  restaurarPerfil,
  usarDesenhoNovo,
  visaoGeral,
  voltarParaArrumacao,
} from "../dominio.ts";
import { escreverPerfis, lerPerfis } from "../lib/perfis-gravados.ts";

const registros = [
  { id: "a", lugar: { coluna: "larga" as const, ordem: 1 } },
  { id: "b", lugar: { coluna: "estreita" as const, ordem: 1 } },
  { id: "c", lugar: { coluna: "larga" as const, ordem: 2 } },
];

describe("perfis do Painel", () => {
  it("guarda o caminho de volta só em defaults e passa no contrato sem chave nova", () => {
    const geral = visaoGeral(registros);
    const novo = usarDesenhoNovo({ selecionado: geral.id, perfis: [geral] });
    if (!novo) throw new Error("Falta o desenho novo.");
    const state = escreverPerfis(novo);
    expect(mudancaDoPainel.parse({ state })).toEqual({ state });
    expect(Object.keys(JSON.parse(state))).toEqual(["selected", "profiles"]);
    expect(lerPerfis(state)).toEqual(novo);
    expect(escreverPerfis(lerPerfis(state))).toBe(state);
    expect(state.match(/voltar:/g)).toHaveLength(1);
  });

  it("ignora o nome e a referência que Restaurar na versão anterior pôs nos blocos", () => {
    const geral = visaoGeral(registros);
    const novo = usarDesenhoNovo({ selecionado: geral.id, perfis: [geral] });
    const copia = novo?.perfis.at(-1);
    if (!novo || !copia) throw new Error("Falta o desenho novo.");
    const antigo = { ...copia, nome: "Perfil antigo", blocos: copia.padrao };
    const lido = lerPerfis(escreverPerfis({ ...novo, perfis: [geral, antigo] }));
    expect(lido.selecionado).toBe(ID_DO_DESENHO_NOVO);
    expect(lido.perfis.at(-1)).toEqual(copia);
    expect(voltarParaArrumacao(lido)?.selecionado).toBe(geral.id);
  });

  it("cria a visão geral a partir do registro, sem alterar os blocos", () => {
    const antes = structuredClone(registros);
    const perfil = visaoGeral(registros);
    expect(perfil.nome).toBe("Visão geral");
    expect(blocosVisiveis(perfil, registros).map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(registros).toEqual(antes);
  });

  it("retira os blocos da área desativada e os devolve na mesma ordem sem alterar o perfil", () => {
    const perfil = visaoGeral(registros);
    const blocos = blocosVisiveis(perfil, registros).map((bloco) => ({
      ...bloco,
      modulo: bloco.id === "b" ? "outra-area" : bloco.id,
    }));
    const antes = structuredClone(perfil);
    expect(blocosDeAreasAtivas(blocos, new Set(["outra-area"])).map(({ id }) => id)).toEqual([
      "a",
      "c",
    ]);
    expect(blocosDeAreasAtivas(blocos, new Set()).map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(perfil).toEqual(antes);
  });

  it("cria modelos sob pedido com os blocos declarados pela casca", () => {
    const modelos = registros.map((registro) => ({
      ...registro,
      modelos: registro.id === "a" ? (["trabalho"] as const) : (["faculdade"] as const),
    }));
    const trabalho = perfilDeModelo("trabalho", "trabalho", modelos);
    const faculdade = perfilDeModelo("faculdade", "faculdade", modelos);
    expect(trabalho.nome).toBe("Trabalho");
    expect(faculdade.nome).toBe("Faculdade");
    expect(blocosVisiveis(trabalho, modelos).map(({ id }) => id)).toEqual(["a"]);
    expect(blocosVisiveis(faculdade, modelos).map(({ id }) => id)).toEqual(["b", "c"]);
  });

  it("oculta um bloco num perfil sem mudar a visão geral nem os registros", () => {
    const geral = visaoGeral(registros);
    const trabalho = alterarBloco(criarPerfil("trabalho", "Trabalho", geral), registros, "a", {
      visivel: false,
    });
    expect(blocosVisiveis(trabalho, registros).map(({ id }) => id)).toEqual(["b", "c"]);
    expect(blocosVisiveis(geral, registros).map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(registros).toHaveLength(3);
  });

  it("um bloco que sai volta ao mesmo lugar e conserva suas escolhas", () => {
    const perfil = alterarBloco(visaoGeral(registros), registros, "b", { tamanho: "larga" });
    const semB = registros.filter(({ id }) => id !== "b");
    expect(blocosVisiveis(perfil, semB).map(({ id }) => id)).toEqual(["a", "c"]);
    expect(opcoesDosBlocos(perfil, semB)[1]).toMatchObject({
      id: "b",
      disponivel: false,
      tamanho: "larga",
    });
    expect(blocosVisiveis(perfil, registros).map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(blocosVisiveis(perfil, registros)[1]?.tamanho).toBe("larga");
  });

  it("um bloco novo aparece oculto como opção sem alterar o perfil salvo", () => {
    const perfil = visaoGeral(registros);
    const antes = structuredClone(perfil);
    const ampliados = [
      ...registros,
      { id: "novo", lugar: { coluna: "estreita" as const, ordem: 2 } },
    ];
    expect(opcoesDosBlocos(perfil, ampliados).at(-1)).toEqual({
      id: "novo",
      tamanho: "estreita",
      visivel: false,
      disponivel: true,
    });
    expect(blocosVisiveis(perfil, ampliados).map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(perfil).toEqual(antes);
  });

  it("reordena sem deslocar a posição guardada de um bloco indisponível", () => {
    const perfil = visaoGeral(registros);
    const semB = registros.filter(({ id }) => id !== "b");
    const movido = moverBloco(perfil, semB, "c", "subir");
    expect(movido.blocos.map(({ id }) => id)).toEqual(["c", "b", "a"]);
    expect(perfil.blocos.map(({ id }) => id)).toEqual(["a", "b", "c"]);
    expect(moverBloco(movido, semB, "c", "subir")).toBe(movido);
  });

  it("restaura o modelo original sem mudar o nome ou usar o registro atual", () => {
    const geral = visaoGeral(registros);
    const criado = criarPerfil("trabalho", "Trabalho", geral);
    const editado = alterarBloco(criado, registros, "a", { visivel: false, tamanho: "estreita" });
    const restaurado = restaurarPerfil(renomearPerfil(editado, "Trabalho novo"));
    expect(restaurado.nome).toBe("Trabalho novo");
    expect(restaurado.blocos).toEqual(criado.blocos);
    expect(restaurado.blocos).not.toBe(criado.padrao);
  });

  it("impede excluir o último e escolhe outro ao excluir o ativo", () => {
    const geral = visaoGeral(registros);
    const trabalho = criarPerfil("trabalho", "Trabalho", geral);
    expect(excluirPerfil([geral], geral.id, geral.id).situacao).toBe("ultimo");
    expect(excluirPerfil([geral, trabalho], trabalho.id, trabalho.id)).toEqual({
      situacao: "excluido",
      perfis: [geral],
      selecionado: geral.id,
    });
  });

  it("duplica sem compartilhar os blocos e valida o nome", () => {
    const geral = visaoGeral(registros);
    const copia = criarPerfil("novo", "  Faculdade  ", geral);
    expect(copia.nome).toBe("Faculdade");
    expect(copia.blocos).not.toBe(geral.blocos);
    expect(copia.blocos[0]).not.toBe(geral.blocos[0]);
    expect(renomearPerfil(copia, " Casa ").nome).toBe("Casa");
    expect(() => renomearPerfil(copia, "  ")).toThrow();
    expect(() => criarPerfil("novo", " ", geral)).toThrow();
  });

  it("recusa identificadores e lugares duplicados", () => {
    expect(() =>
      visaoGeral([...registros, { id: "a", lugar: { coluna: "larga", ordem: 1 } }]),
    ).toThrow();
    expect(() =>
      opcoesDosBlocos(
        {
          ...visaoGeral(registros),
          blocos: [
            { id: "a", visivel: true, tamanho: "larga" },
            { id: "a", visivel: false, tamanho: "estreita" },
          ],
        },
        registros,
      ),
    ).toThrow();
  });
});
