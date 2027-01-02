/** O derivado da senha leva dezenas de milissegundos: não se calcula com uma conexão presa. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Ambiente } from "../../testes/ambiente.ts";
import { criarIdentidade } from "../identidade.ts";
import { abrirAnotacoes } from "./apoio.ts";

const aoDerivar = vi.hoisted(() => ({ anotar: () => {} }));

vi.mock("better-auth/crypto", async (original) => {
  const real = await original<typeof import("better-auth/crypto")>();
  return {
    ...real,
    hashPassword: (senha: string) => {
      aoDerivar.anotar();
      return real.hashPassword(senha);
    },
  };
});

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
afterAll(() => ambiente?.fechar());

describe.each(["cadastrar", "criarAcesso"] as const)("%s", (porta) => {
  it("calcula o derivado uma vez, sem conexão ocupada", async () => {
    const { conexoes } = ambiente.banco;
    const ocupadas: number[] = [];
    aoDerivar.anotar = () => ocupadas.push(conexoes.totalCount - conexoes.idleCount);
    const identidade = criarIdentidade({
      conexoes,
      segredo: ambiente.fontes.chave,
      origem: "http://localhost:3000",
    });

    await identidade[porta]({
      nome: "Sintética",
      email: `${crypto.randomUUID()}@exemplo.invalid`,
      senha: "senha-sintetica-local",
    });

    expect(ocupadas).toEqual([0]);
  });
});
