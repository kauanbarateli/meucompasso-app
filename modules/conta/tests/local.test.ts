/** Os Ajustes sem conta, pelo executor comum. Só dados inventados. */
import { randomFillSync } from "node:crypto";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { relogioControlado } from "@app/base/relogio";
import { fuso, instante } from "@app/base/tempo";
import { type Comando, criarOperacao, type PortaDeDados } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { describe, expect, it } from "vitest";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import {
  respostaDaCapa,
  respostaDaPreferenciaDoMenu,
  respostaDoPerfil,
  respostaMinhaConta,
} from "../contrato.ts";
import { areaDeAjustes } from "../local.ts";

const APARELHO = "00000000-0000-7000-8000-000000000001";

function aparelho() {
  const relogio = relogioControlado(instante("2026-03-16T14:00:00Z"));
  const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
  const disco = armazemDoMac();
  const abrir = () =>
    abrirDadosLocais({
      conta: APARELHO,
      armazem: disco.porta,
      areas: [areaDeAjustes(APARELHO)],
      relogio,
      fuso: () => fuso("America/Sao_Paulo"),
    });
  const enviar = (
    porta: PortaDeDados,
    command: string,
    observed_version: number,
    changes: Comando["changes"],
    entity_id = APARELHO,
  ) =>
    porta.enviar(
      criarOperacao({ command, entity_id, observed_version, changes }, { ids, relogio }),
    );
  return { ids, disco, abrir, enviar };
}

/** As quatro leituras da tela, cada uma conferida pelo contrato do serviço. */
async function ajustes(porta: PortaDeDados) {
  return {
    conta: respostaMinhaConta.parse(await porta.consultar("minhaConta")),
    perfil: respostaDoPerfil.parse(await porta.consultar("perfilDaConta")),
    menu: respostaDaPreferenciaDoMenu.parse(await porta.consultar("preferenciaDoMenu")),
    capa: respostaDaCapa.parse(await porta.consultar("capaDoPainel")),
  };
}

describe("Ajustes no aparelho", () => {
  it("sem nada gravado, responde o padrão no formato do serviço", async () => {
    const { abrir, disco } = aparelho();
    const lido = await ajustes(abrir());
    expect(lido.conta).toMatchObject({
      nome: "",
      email: null,
      fuso: "America/Sao_Paulo",
      aparencia: { theme: "sistema", transparency: true, reduce_motion: false, version: 1 },
    });
    expect(lido.perfil).toMatchObject({ id: APARELHO, version: 1, name: "", photo_id: null });
    expect(lido.menu).toMatchObject({ id: APARELHO, version: 1, format: "capsula" });
    expect(lido.capa).toMatchObject({ version: 1, choice: "gravura_1", photo: null });
    expect(disco.gravacoes).toHaveLength(0);
  });

  it("grava nome, tema, menu e capa, e reabre com tudo", async () => {
    const { abrir, enviar } = aparelho();
    const porta = abrir();
    const pedidos = [
      ["editarPerfil", { name: { seen: "", next: "Pessoa Inventada" } }],
      ["mudarAparencia", { theme: { seen: "sistema", next: "grafite" } }],
      ["mudarPreferenciaDoMenu", { summaries: { seen: true, next: false } }],
      ["escolherCapaDoPainel", { choice: { seen: "gravura_1", next: "farol" } }],
    ] as const;
    for (const [command, changes] of pedidos)
      expect(await enviar(porta, command, 1, changes)).toMatchObject({
        result: "applied",
        version: 2,
      });

    const lido = await ajustes(abrir());
    expect(lido.conta).toMatchObject({
      nome: "Pessoa Inventada",
      aparencia: { theme: "grafite", transparency: true, version: 2 },
    });
    expect(lido.perfil).toMatchObject({ name: "Pessoa Inventada", version: 2 });
    expect(lido.menu).toMatchObject({ summaries: false, format: "capsula", version: 2 });
    expect(lido.capa).toMatchObject({ choice: "farol", scene: "farol", version: 2 });
  });

  it("recusa foto, atalhos, foto própria e outro identificador, sem mudar nada", async () => {
    const { abrir, ids, enviar } = aparelho();
    const porta = abrir();
    const antes = await ajustes(porta);
    const recusados = [
      ["editarPerfil", { photo_id: { seen: null, next: ids.novo() } }],
      ["editarPerfil", { links: { seen: null, next: [] } }],
      ["escolherCapaDoPainel", { choice: { seen: "gravura_1", next: "foto_propria" } }],
    ] as const;
    for (const [command, changes] of recusados)
      expect(await enviar(porta, command, 1, changes)).toMatchObject({ result: "rejected" });
    const tema = { theme: { seen: "sistema", next: "claro" } };
    expect(await enviar(porta, "mudarAparencia", 1, tema, ids.novo())).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
    expect(await ajustes(porta)).toEqual(antes);
  });
});
