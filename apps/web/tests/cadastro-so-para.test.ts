import { describe, expect, it } from "vitest";
import { emailPodeCriarConta, resumoDoCadastro } from "../servidor/cadastro-so-para.ts";

const chave = "chave-sintetica-de-teste";
const dono = "Dona.Da.Casa@exemplo.invalid";
const ambiente = { RECIBO_CHAVE: chave, CADASTRO_SO_PARA: resumoDoCadastro(dono, chave) };

describe("cadastro só para um e-mail", () => {
  it("sem a variável, qualquer e-mail", () => {
    expect(emailPodeCriarConta("outro@exemplo.invalid", { RECIBO_CHAVE: chave })).toBe(true);
  });

  it("aceita o do resumo, sem contar maiúsculas nem espaços nas pontas", () => {
    expect(emailPodeCriarConta(` ${dono.toLowerCase()} `, ambiente)).toBe(true);
  });

  it("recusa outro, e todos quando falta a chave", () => {
    expect(emailPodeCriarConta("outro@exemplo.invalid", ambiente)).toBe(false);
    expect(emailPodeCriarConta(dono, { CADASTRO_SO_PARA: ambiente.CADASTRO_SO_PARA })).toBe(false);
  });

  it("o resumo não carrega o e-mail e muda com a chave", () => {
    expect(ambiente.CADASTRO_SO_PARA).toMatch(/^[0-9a-f]{64}$/);
    expect(resumoDoCadastro(dono, "outra-chave")).not.toBe(ambiente.CADASTRO_SO_PARA);
  });
});
