/**
 * O extrato importado no exercício de restauração: dois lotes feitos pelo produto, com contagens
 * diferentes de zero, um deles revertido com um lançamento que a pessoa mudou. Só dado sintético.
 */
import { ids, relogio, type Sessao } from "./exercicio-mac.ts";
import type { Servidor } from "./servidor.ts";
import { sql } from "./sinteticos.ts";

const MIGRACOES = [
  "202612272090_contagens_do_lote.sql",
  "202612272091_linha_revertida.sql",
  "202612272092_validar_linha_revertida.sql",
];
const REGRAS = ["statement_import_rows_description", "statement_import_rows_kept_reason"];
const MAPA = {
  colunas: { dia: 0, descricao: 1, valor: 2 },
  data: "dia_mes_ano",
  decimal: ",",
  sinalPositivo: "entrada",
  primeiraLinha: "cabecalho",
  separador: ";",
};

interface Lote {
  revertido: boolean;
  gravados: number;
  conhecidos: number;
  erros: number;
  ignorados: number;
  desfeitos: number;
  mantidos: { motivo: string }[];
}

async function comandar(
  sessao: Sessao,
  command: string,
  entityId: string,
  changes: Record<string, { seen?: unknown; next: unknown }>,
  observed: number | null = null,
) {
  const { receipt } = await sessao.chamar<{ receipt?: { result: string } }>("/api/v1/comandos", {
    contract: "sync/v1",
    command,
    operation_id: ids.novo(),
    entity_id: entityId,
    observed_version: observed,
    after: null,
    created_at: relogio.agora(),
    changes,
  });
  if (receipt?.result !== "applied") throw new Error(`O comando ${command} não foi aplicado.`);
}

const lotesDaConta = async (sessao: Sessao, conta: string) =>
  (
    await sessao.chamar<{ data: { lotes: Lote[] } }>(
      `/api/v1/consultas/importacoesDeExtrato?id=${conta}`,
    )
  ).data.lotes;

/** Do mais novo para o mais antigo, como a consulta responde. */
const contagens = (lotes: readonly Lote[]) =>
  lotes.map((l) => [
    l.gravados,
    l.conhecidos,
    l.erros,
    l.ignorados,
    l.desfeitos,
    l.mantidos.map(({ motivo }) => motivo),
  ]);

export async function importarNaOrigem(sessao: Sessao, servidor: Servidor, titular: string) {
  // Os exemplares deixam os valores ocultos, e assim o produto recusa importar.
  await sql(servidor, "UPDATE money_preferences SET hidden = FALSE WHERE owner_id = $1", [titular]);
  const conta = ids.novo();
  await comandar(sessao, "criarContaBancaria", conta, {
    name: { next: "Banco do exercício" },
    kind: { next: "corrente" },
    initial_cents: { next: 0 },
  });
  const linhas = [1, 2, 3, 4].map((n) => `16/03/2026;Exercício ${n};-${n}0,07`);
  linhas.push("sem data;Exercício ilegível;-1,00");
  const importar = async (lote: string, texto: string[], choices: object[] = []) =>
    comandar(sessao, "importarExtrato", lote, {
      account_id: { next: conta },
      format: { next: "csv" },
      content: {
        next: Buffer.from(`data;descricao;valor\n${texto.join("\n")}\n`).toString("base64"),
      },
      mapping: { next: MAPA },
      choices: { next: choices },
    });
  const primeiro = ids.novo();
  await importar(primeiro, linhas);
  // O segundo repete o primeiro, traz um gasto novo e deixa outro de fora (linha 8).
  await importar(
    ids.novo(),
    [...linhas, "17/03/2026;Exercício 5;-50,07", "17/03/2026;Exercício 6;-60,07"],
    [{ line: 8, action: "ignorar" }],
  );
  const [criado] = await sql<{ id: string; version: number }>(
    servidor,
    "SELECT id, version FROM ledger_entries WHERE owner_id = $1 AND description = 'Exercício 1'",
    [titular],
  );
  if (!criado) throw new Error("O lançamento do primeiro lote não foi criado.");
  await comandar(
    sessao,
    "editarLancamento",
    criado.id,
    { description: { seen: "Exercício 1", next: "Mudado pela pessoa" } },
    criado.version,
  );
  await comandar(sessao, "reverterExtrato", primeiro, { reverted: { seen: false, next: true } }, 1);
  const lotes = await lotesDaConta(sessao, conta);
  const esperadas = [
    [1, 4, 1, 1, 0, []],
    [4, 0, 1, 0, 3, ["alterado"]],
  ];
  if (JSON.stringify(contagens(lotes)) !== JSON.stringify(esperadas)) {
    throw new Error("Os lotes do exercício não saíram com as contagens previstas.");
  }
  return { conta, lotes };
}

export async function conferirNaVolta(
  sessao: Sessao,
  servidor: Servidor,
  naOrigem: { conta: string; lotes: Lote[] },
) {
  const lotes = await lotesDaConta(sessao, naOrigem.conta);
  const [migracoes] = await sql<{ n: number }>(
    servidor,
    "SELECT count(*)::int AS n FROM migrations.applied WHERE name = ANY($1)",
    [MIGRACOES],
  );
  const [regras] = await sql<{ n: number }>(
    servidor,
    "SELECT count(*)::int AS n FROM pg_constraint WHERE conname = ANY($1) AND convalidated",
    [REGRAS],
  );
  return [
    {
      confere: `as ${MIGRACOES.length} migrações do extrato voltaram aplicadas, com as duas regras validadas`,
      ok: migracoes?.n === MIGRACOES.length && regras?.n === REGRAS.length,
    },
    {
      confere: `os ${lotes.length} lotes do extrato voltaram com as mesmas contagens: ${JSON.stringify(contagens(lotes))}`,
      ok: JSON.stringify(lotes) === JSON.stringify(naOrigem.lotes),
    },
  ];
}
