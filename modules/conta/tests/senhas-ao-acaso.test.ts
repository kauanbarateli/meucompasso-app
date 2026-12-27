/**
 * O outro lado das regras de senha fraca: 300 mil senhas boas, sorteadas, e nenhuma recusada.
 * A semente é fixa, então uma recusa se repete e pode ser olhada.
 */
import { describe, expect, it } from "vitest";
import { recusaDaSenha } from "../dominio.ts";
import { ehComumNoBrasil } from "../lib/senhas-comuns-br.ts";
import { SENHAS_VAZADAS } from "../lib/senhas-vazadas.ts";

const POR_FORMA = 60_000;

/** Gerador com semente (mulberry32): o mesmo sorteio em toda máquina. */
function sorteio(semente: number) {
  let estado = semente;
  return (ate: number) => {
    estado = (estado + 0x6d2b79f5) | 0;
    let t = Math.imul(estado ^ (estado >>> 15), 1 | estado);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) % ate) | 0;
  };
}

const MINUSCULAS = "abcdefghijklmnopqrstuvwxyz";
const LETRAS_E_NUMEROS = `${MINUSCULAS}${MINUSCULAS.toUpperCase()}0123456789`;
const SINAIS = "!@#$%&*()-_=+[]{};:,.<>?/|~^";
const TECLADO = `${LETRAS_E_NUMEROS}${SINAIS} `;
const COMUNS = ["ana", "senha", "brasil", "amor", "flamengo", "maria", "mudar"];

const ao = sorteio(20261226);
const texto = (alfabeto: string, tamanho: number) =>
  Array.from({ length: tamanho }, () => alfabeto[ao(alfabeto.length)]).join("");

const FORMAS: Record<string, () => string> = {
  "qualquer tecla": () => texto(TECLADO, 8 + ao(17)),
  "só minúsculas": () => texto(MINUSCULAS, 8 + ao(9)),
  "letras e números": () => texto(LETRAS_E_NUMEROS, 8 + ao(9)),
  "três palavras": () =>
    Array.from({ length: 3 }, () => texto(MINUSCULAS, 4 + ao(4))).join(" -."[ao(3)]),
  // A palavra comum e o ano no meio de sinais, que são mais da metade.
  "quase toda de sinais": () => {
    const miolo = `${COMUNS[ao(COMUNS.length)]}${1950 + ao(80)}`;
    const sinais = texto(SINAIS, miolo.length + 1 + ao(6));
    const corte = ao(sinais.length + 1);
    return `${sinais.slice(0, corte)}${miolo}${sinais.slice(corte)}`;
  },
};

const recusadas = {
  has: (senha: string) => SENHAS_VAZADAS.has(senha) || ehComumNoBrasil(senha),
};

describe("senhas boas ao acaso", () => {
  it.each(Object.entries(FORMAS))("não recusa nenhuma: %s", { timeout: 60_000 }, (_forma, nova) => {
    const recusas: string[] = [];
    for (let i = 0; i < POR_FORMA; i++) {
      const senha = nova();
      if (recusaDaSenha(senha, "clara@exemplo.invalid", recusadas)) recusas.push(senha);
    }
    expect(recusas).toEqual([]);
  });
});
