import type { ModuloNoServidor, TipoVinculavel } from "@app/servidor/modulo";
import { describe, expect, it } from "vitest";
import { reunirVinculaveis } from "../servidor.ts";

const tipo = (nome: string): TipoVinculavel => ({
  tipo: nome,
  titulo: "Exemplos",
  icone: "vinculo",
  listar: async () => [],
  ler: async () => new Map(),
});
const modulo = (id: string, ...tipos: TipoVinculavel[]): ModuloNoServidor => ({
  id,
  vinculaveis: tipos,
  comandos: {},
  consultas: {},
  inventario: [],
  dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
});

describe("registro de tipos vinculáveis", () => {
  it("o Cofre é recusado, qualquer que seja o nome do tipo", () => {
    for (const nome of ["cofre", "segredo", "nota"]) {
      expect(() => reunirVinculaveis([modulo("cofre", tipo(nome))])).toThrow(
        "O Cofre nunca é vinculável.",
      );
    }
    // Nem outro módulo registra um tipo com o nome dele.
    expect(() => reunirVinculaveis([modulo("outro", tipo("cofre_item"))])).toThrow();
  });

  it("um tipo repetido ou mal formado não entra", () => {
    expect(() =>
      reunirVinculaveis([modulo("um", tipo("nota")), modulo("dois", tipo("nota"))]),
    ).toThrow("repetido");
    expect(() => reunirVinculaveis([modulo("um", tipo("Com Espaço"))])).toThrow("recusado");
  });

  it("junta o que cada módulo declara, na ordem do registro", () => {
    const reunidos = reunirVinculaveis([modulo("um", tipo("a")), modulo("dois", tipo("b"))]);
    expect([...reunidos.keys()]).toEqual(["a", "b"]);
  });
});
