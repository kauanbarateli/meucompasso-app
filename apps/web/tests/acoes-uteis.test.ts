import type { ModuloNoServidor } from "@app/servidor/modulo";
import { expect, it } from "vitest";
import { MODULOS } from "../servidor/montagem.ts";

it("declara ações gravadas nas áreas que contam para pessoas ativas", () => {
  const modulos: readonly ModuloNoServidor[] = MODULOS;
  const acoes = Object.fromEntries(
    modulos.map((modulo) => [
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
  expect(acoes.financas).toEqual(
    expect.arrayContaining([
      "criarContaAPagar",
      "editarContaAPagar",
      "pagarConta",
      "criarLancamento",
      "editarLancamento",
      "criarRepeticao",
      "dividirRepeticao",
      "mudarRepeticao",
      "criarOrcamento",
      "editarOrcamento",
      "criarMeta",
      "registrarAporte",
      "importarExtrato",
    ]),
  );
  for (const nome of [
    "desfazerPagamento",
    "excluirContaAPagar",
    "restaurarContaAPagar",
    "excluirLancamento",
    "restaurarLancamento",
    "mudarValoresOcultos",
    "gerarOcorrencia",
    "acertarOcorrencia",
  ]) {
    expect(acoes.financas).not.toContain(nome);
  }
  expect(acoes.captura).toEqual(expect.arrayContaining(["criarCaptura", "converterCaptura"]));
  for (const nome of ["desfazerConversao", "excluirCaptura", "restaurarCaptura"]) {
    expect(acoes.captura).not.toContain(nome);
  }
  for (const nome of ["criarPreferenciaDeAviso", "editarPreferenciaDeAviso"]) {
    expect(acoes.avisos).not.toContain(nome);
  }
  expect(acoes.notas).toEqual(["criarNota", "salvarNota", "criarCaderno"]);
  expect(acoes.conta).not.toContain("mudarAparencia");
  expect(acoes.conta).not.toContain("confirmarEmail");
  expect(acoes.cofre).toEqual([]);
});
