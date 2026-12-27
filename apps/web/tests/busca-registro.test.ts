/** O Cofre é recusado no registro da busca, na montagem (MC23-01). */
import { criarBuscaNoServidor } from "@app/busca/servidor";
import type { FonteDeBusca, ModuloNoServidor } from "@app/servidor/modulo";
import { expect, it } from "vitest";
import { MODULOS } from "../servidor/montagem.ts";

const fonte = (tipo: string): FonteDeBusca => ({
  soNoAplicativo: true,
  tipo,
  grupo: "Qualquer",
  ordem: 9,
  destino: { tela: "/cofre", parametro: "item" },
  ler: async () => [],
  listar: async () => [],
});
const ids = { novo: () => "00000000-0000-4000-8000-000000000001" as never };
const registrar = (de: string, tipo: string) => () =>
  criarBuscaNoServidor({
    ids,
    modulos: MODULOS.map(
      (modulo): ModuloNoServidor =>
        modulo.id === de ? { ...modulo, busca: { fontes: [fonte(tipo)] } } : modulo,
    ),
  });

it("o Cofre não se registra, nem outro módulo registra um registro dele", () => {
  const cofre = MODULOS.find(({ id }) => id === "cofre") as ModuloNoServidor;
  const tipos = [...new Set(Object.values(cofre.comandos).map(({ entidade }) => entidade.tipo))];
  expect(registrar("cofre", "qualquer")).toThrow("O Cofre não se registra na busca.");
  for (const tipo of ["cofre", ...tipos]) {
    expect(registrar("biblioteca", tipo), tipo).toThrow("O Cofre não se registra na busca.");
  }
});

it("a busca acompanha só o que os módulos declaram", () => {
  const busca = (MODULOS as readonly ModuloNoServidor[]).find(({ id }) => id === "busca");
  expect(busca?.acompanha).toEqual(["tarefa", "nota", "projeto", "obra"]);
});
