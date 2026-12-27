/** Processo morto de verdade, com SIGKILL, em pontos diferentes do mesmo trabalho. */
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as pausa } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Ambiente, Pessoa } from "../../testes/ambiente.ts";
import type { Ponto } from "./executor-filho.ts";
import { abrirFila, contar, executorDe, semear, situacao } from "./fila-apoio.ts";
import { efeitoDeReferencia, moduloDaFila } from "./fila-de-teste.ts";

const FILHO = fileURLToPath(new URL("./executor-filho.ts", import.meta.url));
const POSSE = 5 * 60_000;

let ambiente: Ambiente;
let a: Pessoa;
const modulos = [moduloDaFila("efeitos", efeitoDeReferencia)];
beforeAll(async () => {
  ambiente = await abrirFila(modulos);
});
beforeEach(async () => {
  await ambiente.comoAdmin("DELETE FROM jobs; DELETE FROM test_marks; DELETE FROM test_effects");
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

function iniciar(ponto: Ponto) {
  const argumentos = JSON.stringify({
    conexao: ambiente.configuracao("app_service"),
    agora: ambiente.relogio.agora(),
    chave: ambiente.fontes.chave,
    ponto,
  });
  return spawn(process.execPath, [FILHO, argumentos], { stdio: ["ignore", "pipe", "inherit"] });
}

const parado = (filho: ChildProcess) =>
  Promise.race([
    once(filho.stdout as NonNullable<ChildProcess["stdout"]>, "data"),
    once(filho, "exit").then(([codigo]) => {
      throw new Error(`O filho saiu antes de parar, com ${codigo}.`);
    }),
  ]);

/** O banco só desfaz a transação quando percebe que o cliente morreu. */
async function conexoesDoFilho() {
  return (
    await ambiente.comoAdmin(
      `SELECT wait_event FROM pg_stat_activity
       WHERE application_name = 'filho' AND datname = current_database()`,
    )
  ).map((linha) => linha.wait_event);
}

async function matar(filho: ChildProcess) {
  const saiu = once(filho, "exit");
  filho.kill("SIGKILL");
  const [, sinal] = await saiu;
  expect(sinal).toBe("SIGKILL");
  while ((await conexoesDoFilho()).length) await pausa(20);
}

async function outroProcesso() {
  const filho = iniciar("nenhum");
  const [codigo] = await once(filho, "exit");
  expect(codigo).toBe(0);
}

const resultado = async () => ({
  marcas: await contar(ambiente, "test_marks"),
  efeitos: await contar(ambiente, "test_effects"),
  recibos: await contar(
    ambiente,
    "operation_receipts",
    `owner_id = '${a.titular}' AND channel = 'trabalho' AND result = 'applied'`,
  ),
});
const NADA = { marcas: 0, efeitos: 0, recibos: 0 };
const UMA_VEZ = { marcas: 1, efeitos: 1, recibos: 1 };

/** Enquanto a posse vale, ninguém toma; depois dela, outro processo conclui. */
async function reiniciarDepoisDaPosse(id: string) {
  await outroProcesso();
  expect(await situacao(ambiente, id)).toMatchObject({ status: "running", attempts: 1 });
  expect(await resultado()).toEqual(NADA);

  ambiente.relogio.avancar(POSSE + 1);
  await outroProcesso();

  expect(await situacao(ambiente, id)).toMatchObject({ status: "done", attempts: 2 });
  expect(await resultado()).toEqual(UMA_VEZ);
}

describe("processo morto no meio do trabalho", () => {
  it.each(["na-preparacao", "antes-do-efeito", "depois-do-efeito"] as const)(
    "morto %s, outro conclui depois da posse e o efeito aparece uma vez",
    async (ponto) => {
      const { id } = await semear(ambiente, a, "efeitos");
      const filho = iniciar(ponto);
      await parado(filho);
      await matar(filho);

      expect(await resultado()).toEqual(NADA);
      await reiniciarDepoisDaPosse(id);
    },
  );

  it("morto enquanto conclui, o efeito já escrito é desfeito junto", async () => {
    const { id } = await semear(ambiente, a, "efeitos");
    await ambiente.comoAdmin(`
      CREATE FUNCTION demorar() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN PERFORM pg_sleep(1); RETURN NEW; END $$;
      CREATE TRIGGER demorar BEFORE UPDATE ON jobs
        FOR EACH ROW WHEN (NEW.status = 'done') EXECUTE FUNCTION demorar();
    `);
    try {
      const filho = iniciar("nenhum");
      // O efeito e o recibo já foram escritos; falta a conclusão confirmar.
      while (!(await conexoesDoFilho()).includes("PgSleep")) await pausa(20);
      await matar(filho);
    } finally {
      await ambiente.comoAdmin("DROP TRIGGER demorar ON jobs; DROP FUNCTION demorar");
    }

    expect(await resultado()).toEqual(NADA);
    await reiniciarDepoisDaPosse(id);
  });

  it("morto depois de concluir, ninguém refaz", async () => {
    const { id } = await semear(ambiente, a, "efeitos");
    const filho = iniciar("depois-de-concluir");
    await parado(filho);
    await matar(filho);

    ambiente.relogio.avancar(POSSE + 1);
    await outroProcesso();
    await executorDe(ambiente).executar();

    expect(await situacao(ambiente, id)).toMatchObject({ status: "done", attempts: 1 });
    expect(await resultado()).toEqual(UMA_VEZ);
  });
});
