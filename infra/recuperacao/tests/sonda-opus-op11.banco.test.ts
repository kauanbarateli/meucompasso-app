/**
 * Sonda da revisão do OP-11 (4f9fdefc). Destino: infra/recuperacao/tests/
 * pnpm vitest run --project banco --reporter=verbose infra/recuperacao/tests/sonda-opus-op11.banco.test.ts
 * Verde = o defeito não existe. Só dado sintético.
 */
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { conectar } from "../../banco/local.ts";
import { semear } from "../../banco/sementes.ts";
import { criarArmazem } from "../armazem.ts";
import { ativarProtecaoDaCopia, executarCopia } from "../comando.ts";
import { copiar } from "../copia.ts";
import { publicarCopia } from "../publicacao.ts";
import { criarArmazenamentoSimulado } from "../simulado.ts";
import { enviarArquivo, pdf } from "../sinteticos.ts";
import { type Cenario, criarCenario } from "./apoio.ts";

let cenario: Cenario;
const pastas: string[] = [];
const agora = () => new Date();
beforeAll(async () => {
  cenario = await criarCenario(inject("banco"));
});
afterAll(async () => {
  await cenario.fechar();
  for (const pasta of pastas) await rm(pasta, { recursive: true, force: true });
});

async function pastaNova() {
  const pasta = await mkdtemp(join(tmpdir(), "sonda-op11-"));
  pastas.push(pasta);
  return pasta;
}

/** Só com as migrações do produto. `cenario.origem()` reinstala a captura e esconderia a falta. */
async function soMigrada() {
  const modelo = inject("banco");
  const base = cenario.baseNova();
  const admin = await conectar(modelo, modelo.usuario, "postgres");
  try {
    await admin.query(`CREATE DATABASE ${base} TEMPLATE ${modelo.banco} OWNER app_migrator`);
  } finally {
    await admin.end();
  }
  return { modelo, base };
}

it("A1 depois das migrações, nenhuma tabela fica sem captura", async () => {
  const { base } = await soMigrada();
  const linhas = await cenario.sql<{ nome: string }>(
    base,
    `SELECT format('%s.%s', schema_name, table_name) AS nome
       FROM recovery.tables WHERE NOT captured ORDER BY 1`,
  );
  console.log("A1 sem captura:", linhas);
  expect(linhas).toEqual([]);
}, 60_000);

it("A2 a primeira cópia de um banco só migrado termina", async () => {
  const { modelo, base } = await soMigrada();
  await semear({ ...modelo, banco: base, usuario: "app_service" });
  const pasta = await pastaNova();
  const resultado = await copiar({
    armazem: criarArmazem({ pasta: join(pasta, "preparo"), chave: randomBytes(32) }),
    agora,
    origem: cenario.servidor(base),
    armazenamento: criarArmazenamentoSimulado(),
    oficina: cenario.servidor(cenario.baseNova()),
  }).then(
    ({ ponto }) => `ponto ${ponto}`,
    (erro: Error) => `recusou: ${erro.message}`,
  );
  console.log("A2", resultado);
  expect(resultado).toBe("ponto 1");
}, 90_000);

it("B um arquivo sem bytes não mantém as gravações de todos fechadas", async () => {
  const pasta = await pastaNova();
  const preparo = join(pasta, "preparo");
  const cifra = randomBytes(32);
  const acervo = criarArmazenamentoSimulado();
  const drive = criarArmazenamentoSimulado();
  const origem = await cenario.origem();
  const captura = () => ({
    agora,
    origem: origem.servidor,
    armazenamento: drive,
    oficina: cenario.servidor(cenario.baseNova()),
  });
  const primeira = await copiar({
    ...captura(),
    armazem: criarArmazem({ pasta: preparo, chave: cifra }),
  });
  const operacao = { acervo, pasta: preparo, cifra, origem: primeira.origem, agora };
  await expect(ativarProtecaoDaCopia({ operacao, captura: captura() })).rejects.toThrow();
  expect(await cenario.sql(origem.base, "SELECT configured FROM recovery.copy_control")).toEqual([
    { configured: false },
  ]);
  await publicarCopia(operacao);
  await ativarProtecaoDaCopia({ operacao, captura: captura() });

  const enviado = await enviarArquivo(cenario.servico(origem.base), drive, {
    email: "a@exemplo.invalid",
    conteudo: pdf("some do armazenamento antes da primeira cópia"),
  });
  const [linha] = await cenario.sql<{ current_key: string }>(
    origem.base,
    "SELECT current_key FROM stored_objects WHERE id = $1",
    [enviado.objeto],
  );
  if (!linha) throw new Error("Arquivo sintético ausente.");
  drive.perder(linha.current_key);

  const rodada = () =>
    executarCopia({ operacao, captura: captura() }).then(
      (resultado) => resultado as string,
      (erro: Error) => `recusou: ${erro.message}`,
    );
  const pendentes = async () =>
    (
      await cenario.sql<{ n: number }>(
        origem.base,
        "SELECT count(*)::int AS n FROM recovery.changes",
      )
    )[0]?.n;
  expect(await rodada()).toBe("executada");
  expect(await rodada()).toBe("executada");
  await cenario.sql(
    origem.base,
    "UPDATE recovery.changes SET recorded_at = clock_timestamp() - interval '54 minutes'",
  );
  // A cópia voltou e rodou de novo: a trava tem de abrir.
  expect(await rodada()).toBe("executada");
  expect(await pendentes()).toBe(0);
  const [trava] = await cenario.sql<{ fechada: boolean }>(
    origem.base,
    "SELECT recovery.write_blocked() AS fechada",
  );
  expect(trava?.fechada).toBe(false);
}, 120_000);
