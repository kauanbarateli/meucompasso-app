import { expect, it } from "vitest";
import { MODULOS } from "../servidor/montagem.ts";

it("declara ações gravadas nas áreas que contam para pessoas ativas", () => {
  const acoes = Object.fromEntries(
    MODULOS.map((modulo) => [
      modulo.id,
      Object.entries(modulo.comandos)
        .filter(([, comando]) => comando.acaoUtil)
        .map(([nome]) => nome),
    ]),
  );
  expect(acoes.tarefas).toEqual(
    expect.arrayContaining(["criarTarefa", "editarTarefa", "concluirTarefa", "reabrirTarefa"]),
  );
  expect(acoes.tarefas).not.toContain("excluirTarefa");
  expect(acoes.tarefas).not.toContain("restaurarTarefa");
  expect(acoes.habitos).toEqual(
    expect.arrayContaining([
      "criarHabito",
      "editarHabito",
      "pausarHabito",
      "retomarHabito",
      "marcarDia",
    ]),
  );
  expect(acoes.biblioteca).toEqual(expect.arrayContaining(["criarLivro", "registrarLeitura"]));
  expect(acoes.agenda).toEqual(
    expect.arrayContaining(["criarEvento", "editarEvento", "criarReserva"]),
  );
  expect(acoes.arquivos).toEqual(expect.arrayContaining(["criarPasta", "registrarEnvioDoDrive"]));
  expect(acoes.cofre).toEqual([]);
});
