/**
 * Sonda da segunda revisão do OP-11 (3cf82aa0 e 6a3664e2). Destino: infra/recuperacao/tests/
 * pnpm vitest run --project banco --reporter=verbose infra/recuperacao/tests/sonda-opus-op11-aviso-e-volta.banco.test.ts
 * Verde = o defeito não existe. Só dado sintético.
 */
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, inject, it, vi } from "vitest";
import { criarArmazem } from "../armazem.ts";
import { ativarProtecaoDaCopia, desativarProtecaoDaCopia, executarCopia } from "../comando.ts";
import { copiar } from "../copia.ts";
import { abrirCopia, publicarCopia } from "../publicacao.ts";
import { restaurar } from "../restauracao.ts";
import { copiarParaAcervo } from "../rodada.ts";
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

/** Uma origem com o primeiro ponto confirmado no acervo e a proteção ligada pelo comando. */
async function ligada() {
  const pasta = await mkdtemp(join(tmpdir(), "sonda-op11-"));
  pastas.push(pasta);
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
  await publicarCopia(operacao);
  await ativarProtecaoDaCopia({ operacao, captura: captura() });
  return { pasta, drive, origem, captura, operacao };
}

it("H a rodada que deixou um arquivo sem bytes avisa quem a rodou", async () => {
  const { drive, origem, captura, operacao } = await ligada();
  const enviado = await enviarArquivo(cenario.servico(origem.base), drive, {
    email: "a@exemplo.invalid",
    conteudo: pdf("some antes de a cópia passar"),
  });
  const [linha] = await cenario.sql<{ current_key: string }>(
    origem.base,
    "SELECT current_key FROM stored_objects WHERE id = $1",
    [enviado.objeto],
  );
  if (!linha) throw new Error("Arquivo sintético ausente.");
  drive.perder(linha.current_key);

  const ditos: unknown[] = [];
  const espias = (["log", "warn", "error"] as const).map((nivel) =>
    vi.spyOn(console, nivel).mockImplementation((...partes) => void ditos.push(partes)),
  );
  let resultado: unknown;
  try {
    resultado = await executarCopia({ operacao, captura: captura() });
  } finally {
    for (const espia of espias) espia.mockRestore();
  }
  // Prova que a falta existe e que o acervo sabe dela.
  const conferencia = await publicarCopia(operacao);
  console.log("H rodada:", resultado, "| dito:", ditos, "| acervo:", conferencia.avisos);
  expect(conferencia.faltas).toEqual([linha.current_key]);
  expect(ditos).toEqual([[JSON.stringify({ codigo: "ARQUIVOS_SEM_BYTES", contagem: 1 })]]);
  expect(JSON.stringify(ditos)).not.toContain(linha.current_key);
  const avisosDaAtivacao: unknown[] = [];
  const espia = vi
    .spyOn(console, "warn")
    .mockImplementation((...partes) => void avisosDaAtivacao.push(partes));
  try {
    await ativarProtecaoDaCopia({ operacao, captura: captura() });
  } finally {
    espia.mockRestore();
  }
  expect(avisosDaAtivacao).toEqual([
    [JSON.stringify({ codigo: "ARQUIVOS_SEM_BYTES", contagem: 1 })],
  ]);
  expect(JSON.stringify(avisosDaAtivacao)).not.toContain(linha.current_key);
}, 120_000);

it("I a base restaurada não herda a proteção ligada sem cópia confirmada dela", async () => {
  const { pasta, origem, captura, operacao } = await ligada();
  await cenario.sql(origem.base, "UPDATE recovery.copy_episodes SET active = true");
  // A completa de rotina leva a linha de controle já ligada.
  await copiarParaAcervo(operacao, { ...captura(), completa: true });
  const aberto = await abrirCopia({ ...operacao, pasta: join(pasta, "oficina") });
  const base = cenario.baseNova();
  await restaurar({
    armazem: aberto.armazem,
    armazenamento: criarArmazenamentoSimulado(),
    agora,
    destino: cenario.servidor(base),
  });
  await cenario.sql(
    base,
    `INSERT INTO recovery.changes (schema_name, table_name, key, recorded_at)
     VALUES ('sintetico', 'sonda', NULL, clock_timestamp() - interval '54 minutes')`,
  );
  const [estado] = await cenario.sql<{
    confirmada: boolean;
    fechada: boolean;
    configurada: boolean;
    ligada: boolean;
    episodios: string;
  }>(
    base,
    `SELECT EXISTS (SELECT 1 FROM recovery.state) AS confirmada,
            recovery.write_blocked() AS fechada,
            (SELECT configured FROM recovery.copy_control) AS configurada,
            (SELECT protection_enabled FROM recovery.copy_control) AS ligada,
            (SELECT count(*)::text FROM recovery.copy_episodes WHERE active) AS episodios`,
  );
  console.log("I", estado);
  expect(estado).toEqual({
    confirmada: false,
    fechada: false,
    configurada: false,
    ligada: false,
    episodios: "0",
  });
}, 120_000);

it("desativa a proteção e recusa reativar com pendência de 54 minutos", async () => {
  const { origem, captura, operacao } = await ligada();
  await desativarProtecaoDaCopia({ operacao, captura: captura() });
  await cenario.sql(
    origem.base,
    `INSERT INTO recovery.changes (schema_name, table_name, key, recorded_at)
    VALUES ('sintetico', 'atraso_ativacao', NULL, clock_timestamp() - interval '54 minutes')`,
  );
  await expect(ativarProtecaoDaCopia({ operacao, captura: captura() })).rejects.toThrow(
    /54 minutos/,
  );
  expect(
    await cenario.sql(
      origem.base,
      "SELECT configured, protection_enabled FROM recovery.copy_control",
    ),
  ).toEqual([{ configured: true, protection_enabled: false }]);
  await cenario.sql(
    origem.base,
    "DELETE FROM recovery.changes WHERE schema_name = 'sintetico' AND table_name = 'atraso_ativacao'",
  );
  await ativarProtecaoDaCopia({ operacao, captura: captura() });
  expect(
    await cenario.sql(
      origem.base,
      "SELECT configured, protection_enabled FROM recovery.copy_control",
    ),
  ).toEqual([{ configured: true, protection_enabled: true }]);
}, 120_000);
