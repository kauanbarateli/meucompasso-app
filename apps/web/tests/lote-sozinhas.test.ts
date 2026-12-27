/** O que só vai sozinho sai do registro dos módulos; a tela e o app do Mac têm de concordar. */
import { readFileSync } from "node:fs";
import { CONSULTAS_NO_CORPO } from "@app/cliente/dados";
import { recusaDoPedido } from "@app/cliente/mac";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { expect, it } from "vitest";
import { MODULOS } from "../servidor/montagem.ts";

const consultas = (MODULOS as readonly ModuloNoServidor[]).flatMap((modulo) =>
  Object.entries(modulo.consultas).map(([name, consulta]) => ({
    name,
    reservada: Boolean(modulo.foraDoLote),
    sozinha: Boolean(consulta.entradaNoCorpo || consulta.deFora || consulta.carregarSemEfeito),
  })),
);

it("o que o serviço só atende sozinho, a tela não põe no lote", () => {
  const postasNoLote = consultas.filter(
    ({ name, sozinha }) =>
      sozinha &&
      recusaDoPedido({ contract: "ponte-mac/v1", type: "consultarLote", queries: [{ name }] }) ===
        null,
  );
  expect(postasNoLote).toEqual([]);
});

it("a lista do app do Mac tem tudo o que o registro manda ir sozinho", () => {
  const swift = readFileSync(
    new URL("../../mac/Packages/ShellKit/Sources/Ponte.swift", import.meta.url),
    "utf8",
  );
  const lista = swift.match(/foraDoLote: Set<String> = \[([\s\S]*?)\]/)?.[1] ?? "";
  const noSwift = new Set([...lista.matchAll(/"([A-Za-z]+)"/g)].map((achado) => achado[1] ?? ""));
  const noRegistro = consultas.filter(({ sozinha, reservada }) => sozinha || reservada);
  expect(noRegistro.filter(({ name }) => !noSwift.has(name))).toEqual([]);
  // O que o app reserva a mais é texto digitado de conector que este registro ainda não monta.
  const registradas = new Set(consultas.map(({ name }) => name));
  expect(
    [...noSwift].filter((name) => !registradas.has(name) && !CONSULTAS_NO_CORPO.has(name)),
  ).toEqual([]);
});
