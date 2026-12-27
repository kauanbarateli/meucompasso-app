import { describe, expect, it } from "vitest";
import vetores from "../../../docs/provas/PR-08/vetores/cofre-v1.json" with { type: "json" };
import { SENHAS_LONGAS_CONHECIDAS } from "../../../packages/base/senhas-longas-conhecidas.ts";
import { conferirFormatoDoCofre, configuracaoDoCofre } from "../contrato.ts";
import { normalizarSenhaDoCofre, senhaDoCofreAceita } from "../dominio.ts";
import { criptografiaDoCofre } from "../interface.tsx";

describe("formato 1 do Cofre", () => {
  it("aceita o formato, o custo e o tamanho de sal fixados pelo PR-08", () => {
    const { senha } = vetores.cofres.a;
    expect(() => conferirFormatoDoCofre(vetores.format, vetores.kdf, senha.salt)).not.toThrow();
    expect(() => conferirFormatoDoCofre(2, vetores.kdf, senha.salt)).toThrow("versao_desconhecida");
    expect(() =>
      conferirFormatoDoCofre(vetores.format, { ...vetores.kdf, memory_kib: 1 }, senha.salt),
    ).toThrow("custo_recusado");
    expect(() => conferirFormatoDoCofre(vetores.format, vetores.kdf, "AA")).toThrow(
      "custo_recusado",
    );
  });

  it("valida somente os campos cifrados e os resumos da configuração", () => {
    const cofre = vetores.cofres.a;
    const campos = {
      format: vetores.format,
      kdf: vetores.kdf,
      password_salt: cofre.senha.salt,
      password_envelope: cofre.senha.envelope,
      password_verifier_hash: cofre.senha.verifier_hash,
      recovery_envelope: cofre.recuperacao.envelope,
      recovery_verifier_hash: cofre.recuperacao.verifier_hash,
      key_proof_hash: cofre.key_proof_hash,
      pass_proof_hash: cofre.key_proof_hash,
    };
    expect(configuracaoDoCofre.safeParse(campos).success).toBe(true);
    expect(
      configuracaoDoCofre.safeParse({ ...campos, password: cofre.senha.password }).success,
    ).toBe(false);
    expect(
      configuracaoDoCofre.safeParse({ ...campos, recovery_envelope: cofre.recuperacao.secret })
        .success,
    ).toBe(false);
  });

  it("normaliza espaços e acentos e conta pontos de código válidos", () => {
    expect(normalizarSenhaDoCofre("Cafe\u0301\u00a0com leite")).toBe("Café com leite");
    expect(senhaDoCofreAceita("🙂".repeat(14))).toBe(false);
    expect(senhaDoCofreAceita("🙂🌿📚🎨🎵🎯🎲🎧🚁🚀🌊☀⭐🍀🐕")).toBe(true);
    expect(senhaDoCofreAceita(`uma frase longa\u0000`)).toBe(false);
    expect(senhaDoCofreAceita(`uma frase longa\ud800`)).toBe(false);
    expect(senhaDoCofreAceita(`uma frase longa\u0378`)).toBe(false);
    expect(senhaDoCofreAceita("123456789012345")).toBe(false);
    expect(senhaDoCofreAceita(" ".repeat(15))).toBe(false);
  });

  it.each([
    "aaaaaaaaaaaaaaa",
    "123123123123123",
    "abcdefghijklmno",
    " frase comprida e variada",
    "frase comprida e variada ",
  ])("recusa repetição, sequência e espaços nas pontas", (senha) =>
    expect(senhaDoCofreAceita(senha)).toBe(false),
  );

  it("recusa as 41 senhas longas da origem em qualquer caixa", () => {
    expect(SENHAS_LONGAS_CONHECIDAS.size).toBe(41);
    for (const senha of SENHAS_LONGAS_CONHECIDAS) {
      expect(senhaDoCofreAceita(senha)).toBe(false);
      expect(senhaDoCofreAceita(senha.toUpperCase())).toBe(false);
    }
  });

  it("abre os itens do vetor e prende a cifra à conta, ao Cofre, ao item e à versão", async () => {
    const { a, b } = vetores.cofres;
    const cofre = criptografiaDoCofre(a.account_id);
    const via = await cofre.porChave(
      {
        vault_id: a.vault_id,
        format: vetores.format,
        kdf: vetores.kdf,
        password_salt: a.senha.salt,
      },
      a.recuperacao.written,
    );
    const { itens: chave } = await via.abrir(a.recuperacao.envelope);
    const vetor = a.itens[0];
    if (!vetor) throw new Error("Vetor sintético ausente.");
    expect(
      await cofre.decifrarItem(a.vault_id, chave, vetor.item_id, vetor.version, vetor.envelope),
    ).toEqual(JSON.parse(vetor.plaintext_utf8));
    await expect(
      cofre.decifrarItem(
        a.vault_id,
        chave,
        a.itens[1]?.item_id ?? b.vault_id,
        vetor.version,
        vetor.envelope,
      ),
    ).rejects.toThrow("nao_autentico");
    await expect(
      cofre.decifrarItem(a.vault_id, chave, vetor.item_id, vetor.version + 1, vetor.envelope),
    ).rejects.toThrow("nao_autentico");
    await expect(
      cofre.decifrarItem(b.vault_id, chave, vetor.item_id, vetor.version, vetor.envelope),
    ).rejects.toThrow("nao_autentico");
    await expect(
      criptografiaDoCofre(b.account_id).decifrarItem(
        a.vault_id,
        chave,
        vetor.item_id,
        vetor.version,
        vetor.envelope,
      ),
    ).rejects.toThrow("nao_autentico");
    const conteudo = JSON.parse(vetor.plaintext_utf8);
    const uma = await cofre.cifrarItem(a.vault_id, chave, vetor.item_id, vetor.version, conteudo);
    const outra = await cofre.cifrarItem(a.vault_id, chave, vetor.item_id, vetor.version, conteudo);
    expect(uma).not.toBe(outra);
    expect(await cofre.decifrarItem(a.vault_id, chave, vetor.item_id, vetor.version, uma)).toEqual(
      conteudo,
    );
    await expect(cofre.decifrarItem(a.vault_id, chave, vetor.item_id, 0, uma)).rejects.toThrow(
      "versao_invalida",
    );
    await expect(cofre.decifrarItem(a.vault_id, chave, vetor.item_id, 1, "AA")).rejects.toThrow(
      "envelope_invalido",
    );
  });

  it("abre o envelope de recuperação do vetor com uma chave não exportável", async () => {
    const { a, b } = vetores.cofres;
    const cofre = criptografiaDoCofre(a.account_id);
    const metadados = {
      vault_id: a.vault_id,
      format: vetores.format,
      kdf: vetores.kdf,
      password_salt: a.senha.salt,
    };
    const via = await cofre.porChave(metadados, a.recuperacao.written);
    expect(via.verificador).toBe(a.recuperacao.verifier);
    const aberto = await via.abrir(a.recuperacao.envelope);
    expect(aberto.itens.extractable).toBe(false);
    expect(aberto).not.toHaveProperty("provaDaChave");
    expect((await via.abrir(a.recuperacao.envelope, { provaDeTroca: true })).provaDaChave).toBe(
      a.key_proof,
    );
    await expect(cofre.porChave(metadados, b.recuperacao.written)).rejects.toThrow(
      "conferencia_nao_bate",
    );
  });
});
