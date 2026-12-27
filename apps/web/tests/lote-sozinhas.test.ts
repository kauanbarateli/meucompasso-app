/** O que só vai sozinho sai do registro dos módulos; a tela e o app do Mac têm de concordar. */
import { readFileSync } from "node:fs";
import { criarArquivosNoServidor } from "@app/arquivos/servidor";
import { criarClickupNoServidor } from "@app/clickup/servidor";
import { CONSULTAS_NO_CORPO } from "@app/cliente/dados";
import { recusaDoPedido } from "@app/cliente/mac";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { expect, it } from "vitest";
import { comConfigurados, MODULOS } from "../servidor/montagem.ts";

// Com provedores: há consulta que só existe quando o módulo recebe com quem falar. Declarar não
// chama nenhuma dessas portas.
const nada = {} as never;
const registro: readonly ModuloNoServidor[] = comConfigurados(MODULOS, [
  criarClickupNoServidor(async () => [], {
    portas: nada,
    ids: nada,
    transportar: nada,
    alteracao: nada,
  }),
  criarArquivosNoServidor({ gmail: nada }),
]);

const consultas = registro.flatMap((modulo) =>
  Object.entries(modulo.consultas).map(([name, consulta]) => ({
    name,
    reservada: Boolean(modulo.foraDoLote),
    sozinha: Boolean(consulta.entradaNoCorpo || consulta.deFora || consulta.carregarSemEfeito),
    comEstimativa: Boolean(consulta.sozinhaQuando),
  })),
);

const listaDoSwift = (nome: string) => {
  const swift = readFileSync(
    new URL("../../mac/Packages/ShellKit/Sources/Ponte.swift", import.meta.url),
    "utf8",
  );
  const lista = swift.match(new RegExp(`${nome}: Set<String> = \\[([\\s\\S]*?)\\]`))?.[1] ?? "";
  return new Set([...lista.matchAll(/"([A-Za-z]+)"/g)].map((achado) => achado[1] ?? ""));
};
const noLote = (name: string, params?: Record<string, string>) =>
  recusaDoPedido({
    contract: "ponte-mac/v1",
    type: "consultarLote",
    queries: [{ name, ...(params && { params }) }],
  }) === null;

it("o que o serviço só atende sozinho, a tela não põe no lote", () => {
  const sozinhas = consultas.filter(({ sozinha }) => sozinha).map(({ name }) => name);
  expect([...new Set([...sozinhas, ...CONSULTAS_NO_CORPO])].filter((name) => noLote(name))).toEqual(
    [],
  );
});

it("a lista do app do Mac é a do registro, com toda a de texto digitado", () => {
  const noSwift = listaDoSwift("foraDoLote");
  const exigidas = consultas.filter(({ sozinha, reservada }) => sozinha || reservada);
  expect(
    [...exigidas.map(({ name }) => name), ...CONSULTAS_NO_CORPO].filter(
      (name) => !noSwift.has(name),
    ),
  ).toEqual([]);
  const registradas = new Set(consultas.map(({ name }) => name));
  expect([...noSwift].filter((name) => !registradas.has(name))).toEqual([]);
});

it("quem só vai sozinha com estimativa fica fora do lote na tela e no app", () => {
  const nomes = consultas.filter(({ comEstimativa }) => comEstimativa).map(({ name }) => name);
  const id = "019a1b2c-3d4e-7000-8000-000000000001";
  expect(nomes.filter((name) => noLote(name, { id, estimate: "1" }))).toEqual([]);
  expect(nomes.filter((name) => !noLote(name, { id }))).toEqual([]);
  expect([...listaDoSwift("foraDoLoteComEstimativa")].sort()).toEqual(nomes.sort());
});
