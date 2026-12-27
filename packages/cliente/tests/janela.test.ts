import { describe, expect, it } from "vitest";
import {
  abrirJanela,
  aoCair,
  entradaQueSobra,
  fecharJanela,
  type JanelaDaVez,
  MARCA_DA_JANELA,
  nenhumaJanela,
} from "../lib/janela.ts";

describe("uma janela de cada vez", () => {
  const primeira: JanelaDaVez<string> = abrirJanela<string>(nenhumaJanela, "conta bancária");

  it("fecha a que está aberta", () => {
    expect(fecharJanela(primeira, primeira.vez).aberta).toBeNull();
  });

  it("o aviso atrasado da anterior não fecha a que foi pedida depois", () => {
    const fechada = fecharJanela(primeira, primeira.vez);
    const segunda = abrirJanela(fechada, "lançamento");
    expect(fecharJanela(segunda, primeira.vez)).toBe(segunda);
  });

  it("pedida antes de a anterior avisar, a mesma janela nasce de novo", () => {
    const segunda = abrirJanela(primeira, "conta bancária");
    expect(segunda.vez).not.toBe(primeira.vez);
    expect(fecharJanela(segunda, primeira.vez)).toBe(segunda);
  });
});

/** O histórico do navegador só com o que a peça usa: empilhar, trocar o topo e voltar. */
function historico() {
  const entradas: Record<string, unknown>[] = [{}];
  let atual = 0;
  const estado = () => entradas[atual] ?? {};
  return {
    marca: () => estado()[MARCA_DA_JANELA],
    /** Abre uma janela e devolve o estado de baixo, que ela guarda. */
    abrir(marca: string) {
      const anterior = estado();
      entradas.splice(++atual, entradas.length, { ...anterior, [MARCA_DA_JANELA]: marca });
      return anterior;
    },
    /** A janela do topo sai da tela sem voltar. */
    desmontar(anterior: unknown) {
      entradas[atual] = entradaQueSobra(estado(), anterior);
    },
    voltar() {
      atual -= 1;
      return estado()[MARCA_DA_JANELA];
    },
  };
}

describe("a entrada que sobra de uma janela desmontada por fora", () => {
  it("não fecha a de baixo quando a de cima, aberta de novo, é fechada", () => {
    const pagina = historico();
    pagina.abrir("detalhe");
    pagina.desmontar(pagina.abrir("comentar"));
    pagina.abrir("comentar de novo");

    const destino = pagina.voltar();

    expect(aoCair(destino, "detalhe", false)).toBe("fica");
    expect(aoCair(destino, "comentar de novo", true)).toBe("segue");
  });

  it("é atravessada quando a de baixo pede para fechar", () => {
    const pagina = historico();
    pagina.abrir("detalhe");
    pagina.desmontar(pagina.abrir("comentar"));

    // A sobra é dela, e por isso o fechar dela pede a volta em vez de sair direto.
    expect(pagina.marca()).toBe("detalhe");
    expect(aoCair(pagina.voltar(), "detalhe", true)).toBe("volta-de-novo");
    expect(aoCair(pagina.voltar(), "detalhe", true)).toBe("segue");
  });

  it("sem janela por baixo, fica sem marca e conserva o resto do estado", () => {
    const sobra = entradaQueSobra(
      { rota: "agenda", [MARCA_DA_JANELA]: "criar" },
      { rota: "agenda" },
    );
    expect(sobra).toStrictEqual({ rota: "agenda" });
  });
});
