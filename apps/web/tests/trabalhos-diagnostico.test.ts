import { catalogoDeDiagnostico, filtrarDiagnostico } from "@app/servidor/diagnostico";
import { expect, it } from "vitest";
import { MODULOS } from "../servidor/montagem.ts";

it("o diagnóstico aceita todos os trabalhos registrados da montagem e recusa nomes desconhecidos", () => {
  const catalogo = catalogoDeDiagnostico(MODULOS);
  const registro = {
    evento: "trabalho",
    nome: "pessoasAtivas",
    canal: "trabalho",
    codigo: "ok",
    duracao_ms: 12,
    contagem: 1,
    request_id: "00000000-0000-7000-8000-000000000001",
  };
  const nomes = [...MODULOS.map(({ id }) => id), "pessoasAtivas"];
  for (const nome of nomes) {
    expect(filtrarDiagnostico({ ...registro, nome }, catalogo), nome).toMatchObject({ nome });
  }
  expect(filtrarDiagnostico({ ...registro, nome: "trabalhoDesconhecido" }, catalogo)).toBeNull();
});

it("o diagnóstico aceita alvos registrados do interruptor e recusa desconhecidos", () => {
  const catalogo = catalogoDeDiagnostico(MODULOS);
  const registro = {
    evento: "interruptor",
    nome: "tarefas",
    canal: "trabalho",
    codigo: "ok",
    duracao_ms: 12,
    request_id: "00000000-0000-7000-8000-000000000001",
  };
  expect(filtrarDiagnostico(registro, catalogo)).toMatchObject({ nome: "tarefas" });
  expect(filtrarDiagnostico({ ...registro, nome: "google" }, catalogo)).toMatchObject({
    nome: "google",
  });
  expect(filtrarDiagnostico({ ...registro, nome: "alvoDesconhecido" }, catalogo)).toBeNull();
});
