/** MS-22: trocar o endereço da tela, com e sem entrada nova no histórico. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { acrescentarEndereco, type PortaDeNavegacao, substituirEndereco } from "../interface.tsx";

const porta: PortaDeNavegacao = { endereco: "/agenda", irPara: () => {} };

function historico() {
  const falso = { state: { marca: "desta entrada" }, pushState: vi.fn(), replaceState: vi.fn() };
  vi.stubGlobal("history", falso);
  return falso;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("o endereço da tela", () => {
  it("a casca que tem roteador faz as duas trocas", () => {
    const { pushState, replaceState } = historico();
    const substituir = vi.fn();
    const acrescentar = vi.fn();
    const casca = { ...porta, substituirEndereco: substituir, acrescentarEndereco: acrescentar };

    substituirEndereco(casca, "/agenda?semana=2027-01-04");
    acrescentarEndereco(casca, new URL("https://exemplo.test/agenda?semana=2027-01-11"));

    expect(substituir).toHaveBeenCalledWith("/agenda?semana=2027-01-04");
    expect(acrescentar).toHaveBeenCalledWith("https://exemplo.test/agenda?semana=2027-01-11");
    expect(pushState).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("sem roteador, o navegador guarda o que a entrada de agora tem", () => {
    const { state, pushState, replaceState } = historico();

    substituirEndereco(porta, "/projetos");
    acrescentarEndereco(porta, "/projetos?projeto=sintetico");

    expect(replaceState).toHaveBeenCalledWith(state, "", "/projetos");
    expect(pushState).toHaveBeenCalledWith(state, "", "/projetos?projeto=sintetico");
  });
});
