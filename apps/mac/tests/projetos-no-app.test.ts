// @vitest-environment node
/** Projetos ligado a Tarefas e a Notas, como o app local os monta. Só dados inventados. */
import { randomFillSync } from "node:crypto";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { relogioControlado } from "@app/base/relogio";
import { fuso, instante } from "@app/base/tempo";
import { type Comando, criarOperacao } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { montarAreaDeNotas, notaVinculavelNoApp } from "@app/notas/local";
import { respostaDosItens, respostaDosRegistros } from "@app/projetos/contrato";
import { montarAreaDeProjetos } from "@app/projetos/local";
import { montarAreaDeTarefas } from "@app/tarefas/local";
import { describe, expect, it } from "vitest";
import { documentoDoTexto } from "../../../modules/notas/dominio.ts";
import { pastaEmMemoria } from "../../../modules/notas/tests/pasta-em-memoria.ts";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";

function app() {
  const relogio = relogioControlado(instante("2026-03-16T14:00:00Z"));
  const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
  const disco = armazemDoMac();
  const pasta = pastaEmMemoria();
  /** O que o app pediu à pasta das notas. */
  const naPasta: string[] = [];
  const vigiada = new Proxy(pasta.porta, {
    get(alvo, nome) {
      const valor = Reflect.get(alvo, nome);
      if (typeof valor !== "function") return valor;
      return (...argumentos: unknown[]) => {
        naPasta.push(String(nome));
        return valor.apply(alvo, argumentos);
      };
    },
  });
  const porta = abrirDadosLocais({
    conta: "neste-mac",
    armazem: disco.porta,
    areas: [
      montarAreaDeTarefas({ excluidasVencem: false }),
      montarAreaDeProjetos([notaVinculavelNoApp]),
    ],
    deFora: [montarAreaDeNotas(vigiada)],
    relogio,
    fuso: () => fuso("America/Sao_Paulo"),
  });
  async function enviar(
    command: string,
    entity_id: string,
    observed_version: number | null,
    changes: Record<string, unknown> = {},
  ) {
    const pedido = {
      command,
      entity_id,
      observed_version,
      changes: Object.fromEntries(
        Object.entries(changes).map(([nome, next]) => [nome, { next }]),
      ) as Comando["changes"],
    };
    const recibo = await porta.enviar(criarOperacao(pedido, { ids, relogio }));
    expect(recibo).toMatchObject({ result: "applied" });
    relogio.avancar(1000);
  }
  return { ids, porta, naPasta, enviar };
}

describe("Projetos no app local", () => {
  it("mostra o nome da nota ligada pelo índice, sem ler a pasta", async () => {
    const { ids, porta, naPasta, enviar } = app();
    const projeto = ids.novo();
    const nota = ids.novo();
    await enviar("criarProjeto", projeto, null, { name: "Estufa" });
    await enviar("criarNota", nota, null, {
      title: "Medidas da estufa",
      content: documentoDoTexto("Texto inventado"),
      notebook_id: null,
    });
    const lidas = naPasta.length;
    const escolha = async () =>
      respostaDosRegistros.parse(
        await porta.consultar("registrosVinculaveis", { id: projeto }),
      )?.registros;
    const itens = async () =>
      respostaDosItens
        .parse(await porta.consultar("itensDoProjeto", { id: projeto }))
        ?.grupos.flatMap((grupo) => grupo.itens);

    expect(await escolha()).toMatchObject([
      { id: nota, titulo: "Medidas da estufa", situacao: null, ligado: false },
    ]);
    await enviar("vincularRegistro", ids.novo(), null, {
      project: projeto,
      kind: "nota",
      target: nota,
    });
    expect(await itens()).toMatchObject([
      { alvo: nota, titulo: "Medidas da estufa", destino: `/notas?nota=${nota}` },
    ]);
    expect(await escolha()).toMatchObject([{ id: nota, ligado: true }]);
    await porta.consultar("materiaisRecentes", {});
    await porta.consultar("projetos", {});
    expect(naPasta).toHaveLength(lidas);

    await enviar("excluirNota", nota, 1);
    expect(await itens()).toMatchObject([{ titulo: null, indisponivel: "excluido" }]);
    expect(await escolha()).toEqual([]);
  });
});
