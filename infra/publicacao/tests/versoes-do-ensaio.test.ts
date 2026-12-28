/**
 * O que o ensaio inventa, conferido sem subir contêiner: um erro aqui só apareceria depois de
 * mais de meia hora de ensaio.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { parse } from "yaml";
import { SEGREDO_DAS_CONEXOES, SEGREDO_DO_EMAIL, SEGREDOS_SORTEADOS } from "../alvo.ts";
import {
  configuracaoDoEnsaio,
  VERSOES_DO_ENSAIO,
  versaoDoEnsaio,
} from "../lib/versoes-do-ensaio.ts";
import { conferirMigracoes } from "../migracoes.ts";

const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));
const copia = mkdtempSync(join(tmpdir(), "versoes-do-ensaio-"));
const ler = (arquivo: string) => readFileSync(join(copia, arquivo), "utf8");

beforeAll(() => {
  mkdirSync(join(copia, "infra/banco/migracoes"), { recursive: true });
  cpSync(join(RAIZ, "modules/tarefas"), join(copia, "modules/tarefas"), {
    recursive: true,
    filter: (origem) => !origem.includes("node_modules"),
  });
  for (const versao of Object.values(VERSOES_DO_ENSAIO)) versaoDoEnsaio(copia, versao);
});
afterAll(() => rmSync(copia, { recursive: true, force: true }));

it.each(Object.values(VERSOES_DO_ENSAIO))(
  "a coluna $coluna é declarada no inventário e sai na cópia da conta",
  ({ coluna, classe }) => {
    expect(ler("modules/tarefas/lib/inventario.ts")).toContain(`      ${coluna}: "${classe}",\n`);
    const servidor = ler("modules/tarefas/servidor.ts");
    expect(servidor).toContain(`.as("${coluna}"),\n`);
    expect(servidor).toContain(`        ${coluna}: { rotulo: `);
  },
);

it("as duas migrações passam pela recusa, e é o banco com dado que para a segunda", () => {
  expect(conferirMigracoes(join(copia, "infra/banco/migracoes"))).toEqual([]);
  const { migracao, sql } = VERSOES_DO_ENSAIO.c;
  expect(ler(`infra/banco/migracoes/${migracao}`)).toBe(sql);
  // Só quebra na tarefa que o ensaio semeia. Sem o filtro, quebraria também no teste que
  // atualiza um banco com dados, e a versão cairia na verificação, antes de migrar.
  const [, titulo = ""] = /WHERE title = '([^']+)'/.exec(sql) ?? [];
  expect(readFileSync(join(RAIZ, "infra/banco/sementes.ts"), "utf8")).toContain(`"${titulo}"`);
  expect(
    readFileSync(join(RAIZ, "infra/banco/tests/atualizacao-do-ambiente.banco.test.ts"), "utf8"),
  ).not.toContain(titulo);
});

it("o ensaio tem um valor, mesmo vazio, para cada segredo que o fluxo pede", () => {
  const fluxo = parse(readFileSync(join(RAIZ, ".github/workflows/publicar.yml"), "utf8")) as {
    jobs: Record<string, { steps?: { env?: Record<string, string> }[] }>;
  };
  const pedidos = Object.values(fluxo.jobs).flatMap(({ steps = [] }) =>
    steps.flatMap(({ env = {} }) => Object.keys(env)),
  );
  const tem = new Set([
    ...["BANCO_MIGRADOR_URL", "BANCO_SERVICO_URL"],
    ...[...SEGREDOS_SORTEADOS, SEGREDO_DO_EMAIL, SEGREDO_DAS_CONEXOES],
    ...["VERCEL_TOKEN", "VERCEL_ORG_ID", "VERCEL_PROJECT_ID", "VERCEL_AUTOMATION_BYPASS_SECRET"],
    ...Object.keys(configuracaoDoEnsaio("ensaio")),
  ]);
  expect(pedidos.filter((nome) => !tem.has(nome))).toEqual([]);
  // Como na publicação de verdade: o agendador do ensaio fica desligado.
  expect(configuracaoDoEnsaio("ensaio").AGENDADOR).toBe("desligado");
  expect(configuracaoDoEnsaio("producao").AGENDADOR).toBe("");
});
