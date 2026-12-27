import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { criarPapeisDasSuites, darSenhaAoServico, sortearSenha } from "../papeis.ts";

function banco(falha?: (texto: string) => Error | undefined) {
  const textos: string[] = [];
  return {
    textos,
    query: async (texto: string) => {
      textos.push(texto);
      const erro = falha?.(texto);
      if (erro) throw erro;
    },
  };
}

describe("senha sorteada para os papéis", () => {
  it("passa na regra do Neon e não se repete", () => {
    const senhas = Array.from({ length: 200 }, () => sortearSenha());

    expect(new Set(senhas).size).toBe(200);
    for (const senha of senhas) {
      expect(senha.length).toBeGreaterThanOrEqual(32);
      expect(senha).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(senha).toMatch(/[a-z]/);
      expect(senha).toMatch(/[A-Z]/);
      expect(senha).toMatch(/[0-9]/);
      expect(senha).not.toMatch(/(.)\1\1/);
    }
  });
});

describe("papéis das suítes", () => {
  it("cria o que migra e o que administra, e dá a senha ao do serviço depois da migração", async () => {
    const dono = banco();
    const migrador = banco();

    await criarPapeisDasSuites(dono, "Senha-1");
    await darSenhaAoServico(migrador, "Senha-1");

    expect(dono.textos).toEqual([
      "CREATE ROLE app_migrator LOGIN CREATEROLE BYPASSRLS PASSWORD 'Senha-1'",
      "CREATE ROLE postgres LOGIN CREATEDB CREATEROLE BYPASSRLS PASSWORD 'Senha-1'",
      "GRANT app_migrator TO postgres WITH INHERIT TRUE, SET TRUE",
      "GRANT pg_signal_backend TO postgres",
      // O superusuário do contêiner vê as sessões dos outros, e há suíte que as conta.
      "GRANT pg_monitor TO postgres",
    ]);
    expect(migrador.textos).toEqual(["ALTER ROLE app_service PASSWORD 'Senha-1'"]);
  });

  it.each([0, 1, 5])("o erro do comando %s diz o passo e não leva a senha", async (qual) => {
    const senha = sortearSenha();
    let n = 0;
    // O pior caso: a mensagem e o próprio objeto do erro repetem o comando.
    const falha = (texto: string) =>
      n++ === qual
        ? Object.assign(new Error(`erro em: ${texto}`), { code: "42501", query: texto })
        : undefined;
    const conexao = banco(falha);

    const erro = await (async () => {
      await criarPapeisDasSuites(conexao, senha);
      await darSenhaAoServico(conexao, senha);
    })().catch((causa: unknown) => causa);

    expect(erro).toBeInstanceOf(Error);
    expect((erro as Error).message).toContain("42501");
    expect(inspect(erro, { depth: 6, showHidden: true })).not.toContain(senha);
  });
});
