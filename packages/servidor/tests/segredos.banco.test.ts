/** A credencial cifrada: o que o banco guarda, quem a alcança e a troca da chave. */
import { randomBytes } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Ambiente, abrirAmbiente, type Pessoa } from "../../testes/ambiente.ts";
import type { Transacao } from "../modulo.ts";
import { criarSegredos, lerChaves, type Segredos } from "../segredos.ts";
import { contaDeTeste } from "./apoio.ts";

const chave = () => randomBytes(32).toString("base64");
const UM = chave();
const DOIS = chave();
/** A mesma chave 1, depois a 2 como atual com a 1 ainda à mão, depois só a 2. */
const antiga = criarSegredos(lerChaves(`1:${UM}`));
const trocando = criarSegredos(lerChaves(`2:${DOIS},1:${UM}`));
const nova = criarSegredos(lerChaves(`2:${DOIS}`));

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [], conta: contaDeTeste });
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());
beforeEach(() => ambiente.comoAdmin("DELETE FROM connection_private.connection_secrets"));

const como = <T>(pessoa: Pessoa, trabalho: (banco: Transacao) => Promise<T>) =>
  ambiente.banco.comoPessoa(pessoa.titular, trabalho);
const guardar = (segredos: Segredos, pessoa: Pessoa, id: Id, valor: unknown) =>
  como(pessoa, (banco) => segredos.guardar(banco, pessoa.titular, id, valor));
const ler = (segredos: Segredos, pessoa: Pessoa, id: Id) =>
  como(pessoa, (banco) => segredos.ler(banco, pessoa.titular, id));
const linhas = () =>
  ambiente.comoAdmin<{ id: string; key_number: number; sealed: Buffer }>(
    "SELECT id, key_number, sealed FROM connection_private.connection_secrets ORDER BY id",
  );

describe("o que fica guardado", () => {
  it("volta igual, e o banco não tem o texto", async () => {
    const id = ambiente.novoId();
    const token = `token-sintetico-${chave()}`;
    await guardar(antiga, a, id, { token });

    expect(await ler(antiga, a, id)).toEqual({ token });
    const [linha] = await linhas();
    expect(linha?.key_number).toBe(1);
    expect(linha?.sealed.includes(Buffer.from(token))).toBe(false);
  });

  it("cada gravação usa um número de uso único próprio", async () => {
    const id = ambiente.novoId();
    await guardar(antiga, a, id, "igual");
    const [primeira] = await linhas();
    await guardar(antiga, a, id, "igual");
    const [segunda] = await linhas();
    expect(segunda?.sealed.equals(primeira?.sealed as Buffer)).toBe(false);
  });

  it("o papel da pessoa e o da fila não a alcançam", async () => {
    await guardar(antiga, a, ambiente.novoId(), "segredo");
    const consulta = sql`SELECT * FROM connection_private.connection_secrets`;

    await expect(como(a, (banco) => consulta.execute(banco))).rejects.toMatchObject({
      code: "42501",
    });
    await expect(
      ambiente.banco.comoExecutor((banco) => consulta.execute(banco)),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("outra conta não a lê, nem a troca, nem a apaga", async () => {
    const id = ambiente.novoId();
    await guardar(antiga, a, id, "de A");

    // B pede com o identificador de A e o próprio titular, e depois com o titular de A.
    expect(await ler(antiga, b, id)).toBeNull();
    expect(await como(b, (banco) => antiga.ler(banco, a.titular, id))).toBeNull();
    await como(b, (banco) => antiga.apagar(banco, a.titular, id));
    expect(await ler(antiga, a, id)).toBe("de A");
  });

  it("depois de usada a porta, a transação volta ao papel da pessoa", async () => {
    const papel = await como(a, async (banco) => {
      await antiga.guardar(banco, a.titular, ambiente.novoId(), "x");
      return sql<{ papel: string }>`SELECT current_user AS papel`.execute(banco);
    });
    expect(papel.rows).toEqual([{ papel: "app_person" }]);
  });

  it("a cifra de uma linha não abre em outra", async () => {
    const [um, dois] = [ambiente.novoId(), ambiente.novoId()];
    await guardar(antiga, a, um, "um");
    await guardar(antiga, a, dois, "dois");
    await ambiente.comoAdmin(
      `UPDATE connection_private.connection_secrets SET sealed =
         (SELECT sealed FROM connection_private.connection_secrets WHERE id = $1) WHERE id = $2`,
      [um, dois],
    );
    await expect(ler(antiga, a, dois)).rejects.toThrow("Credencial ilegível.");
  });
});

/** Sete credenciais em duas contas, cifradas com a chave 1. */
async function semear() {
  const guardadas: { pessoa: Pessoa; id: Id; valor: string }[] = [];
  for (let i = 0; i < 7; i += 1) {
    const pessoa = i % 2 ? b : a;
    const id = ambiente.novoId();
    await guardar(antiga, pessoa, id, `credencial-${i}`);
    guardadas.push({ pessoa, id, valor: `credencial-${i}` });
  }
  return guardadas;
}
const conferir = async (segredos: Segredos, guardadas: Awaited<ReturnType<typeof semear>>) => {
  for (const { pessoa, id, valor } of guardadas)
    expect(await ler(segredos, pessoa, id)).toBe(valor);
};

describe("troca de chave", () => {
  it("cifra tudo com a nova, e a antiga pode sair", async () => {
    const guardadas = await semear();

    expect(await trocando.trocarChave(ambiente.banco)).toEqual({ trocadas: 7, ilegiveis: 0 });

    expect(new Set((await linhas()).map((linha) => linha.key_number))).toEqual(new Set([2]));
    await conferir(nova, guardadas);
    expect(await trocando.trocarChave(ambiente.banco)).toEqual({ trocadas: 0, ilegiveis: 0 });
  });

  it("cortada no meio, nenhuma se perde, e retoma de onde parou", async () => {
    const guardadas = await semear();
    // Na terceira gravação, o banco derruba a conexão: o corte de verdade, no meio da troca.
    await ambiente.comoAdmin(`
      CREATE SEQUENCE corte;
      CREATE FUNCTION cortar() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
      BEGIN
        IF nextval('public.corte') = 3 THEN PERFORM pg_terminate_backend(pg_backend_pid()); END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER cortar BEFORE UPDATE ON connection_private.connection_secrets
        FOR EACH ROW EXECUTE FUNCTION cortar();
    `);
    try {
      await expect(trocando.trocarChave(ambiente.banco)).rejects.toThrow();
    } finally {
      await ambiente.comoAdmin(
        `DROP TRIGGER cortar ON connection_private.connection_secrets;
         DROP FUNCTION cortar(); DROP SEQUENCE corte`,
      );
    }
    const chaves = (await linhas()).map((linha) => linha.key_number);
    expect(chaves.filter((numero) => numero === 2)).toHaveLength(2);
    expect(chaves.filter((numero) => numero === 1)).toHaveLength(5);
    await conferir(trocando, guardadas);

    expect(await trocando.trocarChave(ambiente.banco)).toEqual({ trocadas: 5, ilegiveis: 0 });
    await conferir(nova, guardadas);
  });

  it("sem a chave que abre uma linha, ela fica como está e é contada", async () => {
    const id = ambiente.novoId();
    await guardar(antiga, a, id, "presa");
    const [antes] = await linhas();

    expect(await nova.trocarChave(ambiente.banco)).toEqual({ trocadas: 0, ilegiveis: 1 });

    expect((await linhas())[0]).toEqual(antes);
    await expect(ler(nova, a, id)).rejects.toThrow("Credencial ilegível.");
  });
});
