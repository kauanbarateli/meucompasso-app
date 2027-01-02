import { expect, it } from "vitest";
import {
  centavosDoCusto,
  chaveDaFonte,
  conferirFontes,
  naJanelaDoPagamento,
  reservarNoTeto,
  validarFontesDoAssistente,
} from "../dominio.ts";

const tarefas = { modulo: "tarefas" } as const;
const biblioteca = { modulo: "biblioteca" } as const;
const a = { conexao: "01800000-0000-7000-8000-000000000001" };
const b = { conexao: "01800000-0000-7000-8000-000000000002" };

it("só escolhe fontes autorizadas, mesmo quando chega outro módulo ou outra conta", () => {
  const concedidas = new Map([
    [chaveDaFonte(tarefas), 1],
    [chaveDaFonte(a), 3],
  ]);
  expect(conferirFontes([tarefas, biblioteca, a, b, a], concedidas)).toEqual([
    { fonte: tarefas, versao: 1 },
    { fonte: a, versao: 3 },
  ]);
  expect(conferirFontes([tarefas, a], new Map())).toEqual([]);
});

it("recusa o Cofre na declaração e se a montagem receber um registro inválido", () => {
  // @ts-expect-error O Cofre não faz parte das fontes possíveis.
  const registrarCofre = () => validarFontesDoAssistente([{ modulo: "cofre" }]);
  expect(registrarCofre).toThrow("Fonte de inteligência artificial inválida.");
});

it("recusa ausência de teto e gasto acima do disponível, incluindo outras reservas", () => {
  expect(reservarNoTeto(null, 0, 1)).toBe("sem_teto");
  expect(reservarNoTeto(0, 0, 0)).toBe("teto_atingido");
  expect(reservarNoTeto(10, 6, 5)).toBe("teto_atingido");
  expect(reservarNoTeto(10, 6, 4)).toBe("reservado");
  expect(reservarNoTeto(10, 10, 0)).toBe("teto_atingido");
});

it("arredonda custo positivo menor que um centavo para cima e conserva custo zero", () => {
  expect(centavosDoCusto(0)).toBe(0);
  expect(centavosDoCusto(1)).toBe(1);
  expect(centavosDoCusto(10_000)).toBe(1);
  expect(centavosDoCusto(10_001)).toBe(2);
  expect(() => centavosDoCusto(-1)).toThrow(RangeError);
  expect(() => centavosDoCusto(0.5)).toThrow(RangeError);
});

it("decidida em outro aparelho, a proposta sai da janela do pagamento", () => {
  expect(naJanelaDoPagamento({ risk: "financeira", state: "pendente" })).toBe(true);
  expect(naJanelaDoPagamento({ risk: "financeira", state: "confirmada" })).toBe(false);
  expect(naJanelaDoPagamento({ risk: "externa", state: "pendente" })).toBe(false);
  expect(naJanelaDoPagamento(undefined)).toBe(false);
});
