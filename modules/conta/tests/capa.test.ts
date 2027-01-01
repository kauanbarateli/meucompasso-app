import { describe, expect, it } from "vitest";
import { alteracaoDaEscolhaDaCapa, apagamentoDaFotoDaCapa, respostaDaCapa } from "../contrato.ts";
import { capaEscolhida, escolhasDoTopo, type TopoGuardado } from "../dominio.ts";

const FOTO = "018fa000-0000-7000-8000-0000000000f1";
const CONTA = "018fa000-0000-7000-8000-0000000000c1";
const guardado = (mudancas: Partial<TopoGuardado> = {}): TopoGuardado => ({
  choice: null,
  photo_id: null,
  focus_x: 5000,
  focus_y: 5000,
  ...mudancas,
});
const PAISAGEM = { image_id: null, focus_x: 5000, focus_y: 5000 };
const comFoto = { photo_id: FOTO, focus_x: 2500, focus_y: 7500 };
const AFOTO = { image_id: FOTO, focus_x: 2500, focus_y: 7500 };

describe("imagem do topo do Painel", () => {
  // Os códigos ficam gravados na conta: mudar a lista pede migração e a tela junto.
  it("guarda os códigos de sempre", () => {
    expect(escolhasDoTopo).toEqual([
      "gravura_1",
      "gravura_2",
      "sem_imagem",
      "foto_propria",
      "farol",
      "dunas",
      "aurora",
      "trem",
      "garca",
      "baloes",
      "casario",
      "baleia",
    ]);
    expect(alteracaoDaEscolhaDaCapa.safeParse({ choice: "gravura_3" }).success).toBe(false);
    expect(alteracaoDaEscolhaDaCapa.safeParse({ choice: null }).success).toBe(false);
    expect(apagamentoDaFotoDaCapa.safeParse({ photo_id: FOTO }).success).toBe(false);
  });

  it("sem escolha, quem tem foto continua com ela e quem não tem fica com a gravura 1", () => {
    expect(capaEscolhida(guardado())).toEqual({
      choice: "gravura_1",
      cover: PAISAGEM,
      photo: null,
    });
    expect(capaEscolhida(guardado(comFoto))).toEqual({
      choice: "foto_propria",
      cover: AFOTO,
      photo: AFOTO,
    });
  });

  it("gravura e sem imagem não apagam a foto nem o enquadramento", () => {
    for (const choice of ["gravura_1", "gravura_2", "sem_imagem"] as const) {
      expect(capaEscolhida(guardado({ ...comFoto, choice }))).toEqual({
        choice,
        cover: PAISAGEM,
        photo: AFOTO,
      });
    }
  });

  it("foto própria sem foto guardada vale a gravura 1", () => {
    expect(capaEscolhida(guardado({ choice: "foto_propria" })).choice).toBe("gravura_1");
  });

  it("lê a resposta do serviço de antes, que só tinha a imagem", () => {
    const antes = { id: CONTA, version: 2 };
    expect(respostaDaCapa.parse({ ...antes, cover: AFOTO })).toEqual({
      ...antes,
      cover: AFOTO,
      choice: "foto_propria",
      photo: AFOTO,
      photo_available: true,
    });
    expect(respostaDaCapa.parse({ ...antes, cover: PAISAGEM })).toEqual({
      ...antes,
      cover: PAISAGEM,
      choice: "gravura_1",
      photo: null,
      photo_available: false,
    });
  });

  it("entrega o que o serviço de agora diz, sem completar por cima", () => {
    const resposta = {
      id: CONTA,
      version: 3,
      cover: PAISAGEM,
      choice: "gravura_2",
      photo: AFOTO,
      photo_available: false,
    };
    expect(respostaDaCapa.parse(resposta)).toEqual(resposta);
  });
});
