import { describe, expect, it } from "vitest";
import { descreverFalha, filtrarDiagnostico } from "../api.ts";

const evento = {
  evento: "consulta",
  nome: "listaDeTarefas",
  canal: "web",
  codigo: "indisponivel",
  duracao_ms: 12,
  request_id: "00000000-0000-7000-8000-000000000001",
  falha: { tipo: "Error", sqlstate: null },
};

const catalogo = {
  consulta: new Set(["listaDeTarefas"]),
};

describe("lista de campos do diagnóstico", () => {
  it("reconstrói o registro e rejeita campos fora da lista em qualquer nível", () => {
    expect(filtrarDiagnostico(evento, catalogo)).toEqual(evento);
    expect(filtrarDiagnostico({ ...evento, title: "MARCADOR" }, catalogo)).toBeNull();
    expect(
      filtrarDiagnostico({ ...evento, falha: { ...evento.falha, stack: "MARCADOR" } }, catalogo),
    ).toBeNull();
  });

  it("recusa texto que pareça um nome ou código técnico", () => {
    for (const alteracao of [
      { nome: "Marcador" },
      { codigo: "marcador" },
      { falha: { tipo: "Marcador", sqlstate: null } },
      { falha: { tipo: "Error", sqlstate: "MARCA" } },
      { duracao_ms: Infinity },
    ]) {
      expect(filtrarDiagnostico({ ...evento, ...alteracao }, catalogo)).toBeNull();
    }
  });
});

it.each(["limite_excedido", "ainda_pode_concluir"])(
  "conserva o código técnico conhecido %s",
  (codigo) => {
    expect(filtrarDiagnostico({ ...evento, codigo }, catalogo)?.codigo).toBe(codigo);
  },
);

it("conserva somente código de banco conhecido, sem mensagem nem código arbitrário", () => {
  const erro = Object.assign(new Error("conteúdo privado"), { code: "XX000" });
  expect(descreverFalha(erro)).toEqual({ tipo: "Error", sqlstate: "XX000" });
  expect(filtrarDiagnostico({ ...evento, falha: descreverFalha(erro) }, catalogo)?.falha).toEqual({
    tipo: "Error",
    sqlstate: "XX000",
  });
  const outro = Object.assign(new Error("conteúdo privado"), { code: "DADO_PRIVADO" });
  expect(descreverFalha(outro)).toEqual({ tipo: "Error", sqlstate: null });
});
