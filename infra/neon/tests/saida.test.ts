import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { criarFiltro } from "../saida.ts";

const MARCADOR = "npg_MarcadorSintetico0";
const PROJETO = "projeto-sintetico-123";

describe("o que sai na tela e nos arquivos", () => {
  const filtro = criarFiltro([PROJETO]);
  filtro.esconder("senha-sorteada-Xyz9");

  it.each([
    ["o segredo informado na criação", `projeto ${PROJETO} não existe`],
    ["o segredo acrescentado depois", "PASSWORD 'senha-sorteada-Xyz9'"],
    ["um endereço com senha", `postgresql://u:${MARCADOR}@ep-x.sa-east-1.aws.neon.tech/b`],
    ["um token solto do Neon", `falhou com ${MARCADOR}`],
    ["o computador da branch", "connect ETIMEDOUT ep-x-pooler.c-2.sa-east-1.aws.neon.tech:5432"],
    ["um objeto de configuração", inspect({ password: "senha-sorteada-Xyz9" })],
  ])("esconde %s", (_, texto) => {
    const limpo = filtro.limpar(texto);

    expect(limpo).not.toMatch(/sintetico|Sorteada|senha-sorteada|neon\.tech|npg_/i);
  });

  it("deixa o resto como está", () => {
    const texto = "3 testes passaram em 2,1 s; banco teste_abc apagado";

    expect(filtro.limpar(texto)).toBe(texto);
  });
});
