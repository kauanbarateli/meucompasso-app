import { describe, expect, it } from "vitest";
import { TEXTOS } from "../legal/textos.ts";
import { cadastroAberto } from "../servidor/cadastro.ts";

describe("o interruptor do cadastro", () => {
  it("a pausa fecha mesmo em casa e só o valor sim a ativa", () => {
    expect(cadastroAberto({ APP_ORIGEM: "http://localhost:3000", CADASTRO_PAUSADO: "sim" })).toBe(
      false,
    );
    expect(cadastroAberto({ APP_ORIGEM: "http://localhost:3000", CADASTRO_PAUSADO: "nao" })).toBe(
      true,
    );
  });

  it.each([
    "http://localhost:3000",
    "http://127.0.0.1:3104",
    "http://[::1]:3000",
    "https://localhost",
  ])("sem a variável, abre em %s", (APP_ORIGEM) => {
    expect(cadastroAberto({ APP_ORIGEM })).toBe(true);
  });

  it.each([
    "https://exemplo.com",
    "http://localhost.exemplo.com",
    "http://127.0.0.1.exemplo.com",
    "http://localhost@exemplo.com",
    "http://exemplo.com/localhost",
    "http://localhost:3000/caminho",
    "ftp://localhost",
    "localhost",
    "",
    undefined,
  ])("sem a variável, fica fechado em %j", (APP_ORIGEM) => {
    expect(cadastroAberto({ APP_ORIGEM })).toBe(false);
  });

  const RESPONDE = {
    RESPONSAVEL_PELOS_DADOS: "Organização de Teste",
    CONTATO_PARA_DADOS: "dados@exemplo.test",
    CABECALHO_DE_REDE: "x-forwarded-for",
  };

  /** Os textos de hoje como ficam depois da revisão jurídica. */
  const REVISADOS = {
    privacidade: TEXTOS.privacidade.map((versao) => ({
      ...versao,
      rascunho: false,
      pendenciasDePublicacao: [],
    })),
    termos: TEXTOS.termos.map((versao) => ({ ...versao, rascunho: false })),
  };

  const RASCUNHOS = {
    privacidade: TEXTOS.privacidade.map((versao) => ({ ...versao, rascunho: true })),
    termos: TEXTOS.termos.map((versao) => ({ ...versao, rascunho: true })),
  };

  it("fora de casa, não abre com texto em rascunho", () => {
    const publicado = { CADASTRO_ABERTO: "sim", APP_ORIGEM: "https://exemplo.com", ...RESPONDE };
    expect(cadastroAberto(publicado, REVISADOS)).toBe(true);
    for (const documento of ["privacidade", "termos"] as const) {
      const textos = { ...REVISADOS, [documento]: RASCUNHOS[documento] };
      expect(cadastroAberto(publicado, textos), documento).toBe(false);
    }
    // A política 2 é rascunho até o responsável aprovar, e até lá os textos de hoje não abrem
    // o cadastro publicado. Ao tirar o rascunho dela, esta linha volta a ser `true`.
    expect(cadastroAberto(publicado), "a política 2 ainda não foi aprovada").toBe(false);
    expect(cadastroAberto({ APP_ORIGEM: "http://localhost:3000" })).toBe(true);
  });

  it("fora de casa, não abre com pendências de publicação mesmo após a revisão", () => {
    const publicado = { CADASTRO_ABERTO: "sim", APP_ORIGEM: "https://exemplo.com", ...RESPONDE };
    const textos = {
      ...REVISADOS,
      privacidade: TEXTOS.privacidade.map((versao) => ({
        ...versao,
        rascunho: false,
        pendenciasDePublicacao: ["um campo por preencher"],
      })),
    };
    expect(cadastroAberto(publicado, textos)).toBe(false);
  });

  it("fora de casa, não abre sem quem responde pelos dados e sem o contato", () => {
    const publicado = { CADASTRO_ABERTO: "sim", APP_ORIGEM: "https://exemplo.com" };
    expect(cadastroAberto({ ...publicado, ...RESPONDE }, REVISADOS)).toBe(true);
    for (const falta of ["RESPONSAVEL_PELOS_DADOS", "CONTATO_PARA_DADOS"]) {
      for (const valor of [undefined, "", "   "]) {
        const ambiente = { ...publicado, ...RESPONDE, [falta]: valor };
        expect(cadastroAberto(ambiente, REVISADOS)).toBe(false);
      }
    }
  });

  it("fora de casa, exige o cabeçalho confiável de rede configurado", () => {
    const publicado = { CADASTRO_ABERTO: "sim", APP_ORIGEM: "https://exemplo.com", ...RESPONDE };
    for (const CABECALHO_DE_REDE of [undefined, "", "   ", "nome inválido", "a,b"]) {
      expect(cadastroAberto({ ...publicado, CABECALHO_DE_REDE }, REVISADOS)).toBe(false);
    }
    expect(cadastroAberto({ ...publicado, CABECALHO_DE_REDE: "x-forwarded-for" }, REVISADOS)).toBe(
      true,
    );
  });

  it("CADASTRO_ABERTO=sim abre fora de casa, e outro valor fecha até em casa", () => {
    const fora = { CADASTRO_ABERTO: "sim", APP_ORIGEM: "https://exemplo.com", ...RESPONDE };
    expect(cadastroAberto(fora, REVISADOS)).toBe(true);
    for (const CADASTRO_ABERTO of ["", "nao", "true", "SIM"]) {
      expect(cadastroAberto({ CADASTRO_ABERTO, APP_ORIGEM: "http://localhost:3000" })).toBe(false);
    }
  });
});
