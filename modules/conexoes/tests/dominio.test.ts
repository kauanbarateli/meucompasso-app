import { instante } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  aceitaResultado,
  acessoConcedido,
  apagarConteudoEm,
  type Conexao,
  conteudoAVista,
  type Passagem,
  passar,
  permissoesConcedidas,
  precisaRenovar,
  situacaoNaTela,
} from "../dominio.ts";

const ONTEM = instante("2026-03-15T14:00:00Z");
const HOJE = instante("2026-03-16T14:00:00Z");

const ativa: Conexao = {
  situacao: "ativa",
  motivo: null,
  geracao: 3,
  precisaDesde: null,
  atualizadaEm: ONTEM,
  falhouEm: null,
};
const vencida: Conexao = {
  ...ativa,
  situacao: "precisa_reconectar",
  motivo: "expirada",
  precisaDesde: ONTEM,
};
const desconectada: Conexao = { ...ativa, situacao: "desconectada", geracao: 4 };

const depois = (conexao: Conexao, passagem: Passagem) => passar(conexao, passagem, HOJE);

describe("passagens entre as situações", () => {
  it("autorizar reativa de qualquer situação, em uma geração nova", () => {
    for (const antes of [ativa, vencida, desconectada]) {
      expect(depois(antes, { tipo: "autorizada" })).toEqual({
        ...antes,
        situacao: "ativa",
        motivo: null,
        precisaDesde: null,
        falhouEm: null,
        geracao: antes.geracao + 1,
      });
    }
  });

  it("vencida, recusada ou revogada precisa reconectar, com o motivo e desde quando", () => {
    for (const motivo of ["expirada", "recusada", "revogada"] as const) {
      expect(depois(ativa, { tipo: "perdeu_autorizacao", motivo })).toEqual({
        ...ativa,
        situacao: "precisa_reconectar",
        motivo,
        precisaDesde: HOJE,
      });
    }
  });

  it("perder de novo não recomeça o prazo, nem traz de volta a desconectada", () => {
    const passagem = { tipo: "perdeu_autorizacao", motivo: "revogada" } as const;
    expect(depois(vencida, passagem)).toBeNull();
    expect(depois(desconectada, passagem)).toBeNull();
  });

  it("falha temporária não muda a situação e guarda a hora da última atualização", () => {
    const falhou = depois(ativa, { tipo: "falhou_por_enquanto" });
    expect(falhou).toEqual({ ...ativa, falhouEm: HOJE });
    expect(depois(falhou as Conexao, { tipo: "atualizada" })).toEqual({
      ...ativa,
      atualizadaEm: HOJE,
    });
  });

  it("falha ou sucesso de quem não está ativa não se aplica", () => {
    for (const conexao of [vencida, desconectada]) {
      expect(depois(conexao, { tipo: "falhou_por_enquanto" })).toBeNull();
      expect(depois(conexao, { tipo: "atualizada" })).toBeNull();
    }
  });

  it("desconectar vale de qualquer situação, uma vez, em uma geração nova", () => {
    for (const antes of [ativa, vencida]) {
      expect(depois(antes, { tipo: "desconectada" })).toMatchObject({
        situacao: "desconectada",
        motivo: null,
        precisaDesde: null,
        geracao: antes.geracao + 1,
      });
    }
    expect(depois(desconectada, { tipo: "desconectada" })).toBeNull();
  });
});

describe("resultado que chega depois", () => {
  it("só vale o da geração atual de uma conexão ativa", () => {
    expect(aceitaResultado(ativa, 3)).toBe(true);
    expect(aceitaResultado(ativa, 2)).toBe(false);
    expect(aceitaResultado(vencida, 3)).toBe(false);
    expect(aceitaResultado(desconectada, 4)).toBe(false);
  });
});

describe("conteúdo externo", () => {
  it("fica à vista na ativa, mesmo falhando, e some na hora nas outras", () => {
    expect(conteudoAVista(ativa)).toBe(true);
    const falhando: Conexao = { ...ativa, falhouEm: HOJE };
    expect(conteudoAVista(falhando)).toBe(true);
    expect(conteudoAVista(vencida)).toBe(false);
    expect(conteudoAVista(desconectada)).toBe(false);
  });

  it("é apagado no prazo contado de quando passou a precisar reconectar", () => {
    expect(apagarConteudoEm(vencida, 30)).toBe("2026-04-14T14:00:00.000Z");
    expect(apagarConteudoEm(ativa, 30)).toBeNull();
    expect(apagarConteudoEm(desconectada, 30)).toBeNull();
  });
});

describe("situação mostrada", () => {
  const nada = { autorizando: false, faltando: 0 };
  const falhando: Conexao = { ...ativa, falhouEm: HOJE };

  it("diz conectado, em parte, atrasada ou que precisa reconectar", () => {
    expect(situacaoNaTela(ativa, nada)).toBe("conectado");
    expect(situacaoNaTela(ativa, { ...nada, faltando: 1 })).toBe("conectado_em_parte");
    expect(situacaoNaTela(falhando, { ...nada, faltando: 1 })).toBe("atualizacao_atrasada");
    expect(situacaoNaTela(vencida, { ...nada, faltando: 1 })).toBe("precisa_reconectar");
  });

  it("uma autorização aberta aparece como conectando", () => {
    for (const conexao of [ativa, vencida]) {
      expect(situacaoNaTela(conexao, { ...nada, autorizando: true })).toBe("conectando");
    }
  });

  it("a desconectada que ainda não foi revogada está desconectando, com ou sem autorização", () => {
    expect(situacaoNaTela(desconectada, nada)).toBe("desconectando");
    expect(situacaoNaTela(desconectada, { ...nada, autorizando: true })).toBe("desconectando");
  });
});

describe("concessão", () => {
  const pedidas = [
    { id: "ler", nome: "Ler", escopos: ["itens.ler"], acesso: "consultar" },
    {
      id: "escrever",
      nome: "Escrever",
      escopos: ["itens.ler", "itens.escrever"],
      acesso: "editar",
    },
    { id: "propor", nome: "Propor", escopos: ["itens.propor"], acesso: "confirmar" },
  ] as const;

  it("ativa só a permissão com todos os escopos concedidos", () => {
    expect(permissoesConcedidas(pedidas, ["itens.ler", "itens.propor", "extra"])).toEqual({
      concedidas: ["ler", "propor"],
      faltando: ["escrever"],
    });
  });

  it("sem escopo algum, nada é concedido", () => {
    expect(permissoesConcedidas(pedidas, [])).toEqual({
      concedidas: [],
      faltando: ["ler", "escrever", "propor"],
    });
  });

  it("o alcance sai do que foi concedido, e nunca do que foi pedido", () => {
    expect(acessoConcedido(pedidas, ["ler"])).toBe("consultar");
    expect(acessoConcedido(pedidas, ["ler", "propor"])).toBe("confirmar");
    expect(acessoConcedido(pedidas, ["ler", "escrever", "propor"])).toBe("editar");
    expect(acessoConcedido(pedidas, [])).toBeNull();
  });
});

describe("renovação", () => {
  it("renova quando falta menos que a folga, e nunca o que não vence", () => {
    const daquiAUmaHora = instante("2026-03-16T15:00:00Z");
    expect(precisaRenovar(daquiAUmaHora, HOJE, 60_000)).toBe(false);
    expect(precisaRenovar(instante("2026-03-16T14:00:30Z"), HOJE, 60_000)).toBe(true);
    expect(precisaRenovar(ONTEM, HOJE, 60_000)).toBe(true);
    expect(precisaRenovar(null, HOJE, 60_000)).toBe(false);
  });
});
