/**
 * O que o exercício confere na base restaurada: cada módulo registrado, a conta excluída e a
 * lista de versões dos arquivos. Só saem nomes de tabela, identificadores e contagens.
 */
import { createHash } from "node:crypto";
import { MODULOS } from "../../apps/web/servidor/montagem.ts";
import { identificador } from "./catalogo.ts";
import type { Servidor } from "./servidor.ts";
import type { criarArmazenamentoSimulado } from "./simulado.ts";
import { sql } from "./sinteticos.ts";

const qualificada = (tabela: string) =>
  (tabela.includes(".") ? tabela : `public.${tabela}`).split(".").map(identificador).join(".");

/** A restauração muda estas de propósito; cada mudança tem a conferência dela no exercício. */
const MUDAM_NA_RESTAURACAO = new Set([
  // Projeção dos recibos: repor uma exclusão publica a série de todas as contas.
  "activity_private.useful_activity",
  "public.external_operations",
  // Índice derivado das falas: sai na restauração e um trabalho o refaz (`busca.ts`).
  "public.meeting_search_entries",
  "public.notices",
]);

/**
 * Linhas que só existem com um processo no meio do caminho: o exercício as deixa na conta que
 * vai sair, e a que fica não as tem no ponto.
 */
export const EM_ANDAMENTO: readonly [tabela: string, coluna: string][] = [
  ["public.account_erasures", "owner_id"],
  ["public.connection_account_deletions", "owner_id"],
  ["identity.separated_access", "user_id"],
  ["identity.password_recovery", "owner_id"],
  ["identity.email_confirmation", "owner_id"],
  ["identity.unconfirmed_recovery", "owner_id"],
  ["identity.pending_email_change", "owner_id"],
];
const NA_OUTRA_CONTA = new Set(EM_ANDAMENTO.map(([tabela]) => tabela));

export type RetratoDaConta = Record<string, { linhas: number; resumo: string }>;

/** As linhas de uma conta em cada tabela que os módulos registrados declaram. */
export async function retratoDaConta(servidor: Servidor, titular: string) {
  const retrato: RetratoDaConta = {};
  for (const modulo of MODULOS) {
    for (const { tabela } of modulo.inventario) {
      const nome = tabela.includes(".") ? tabela : `public.${tabela}`;
      const [temDono] = await sql(
        servidor,
        `SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass($1) AND attname = 'owner_id'
            AND NOT attisdropped`,
        [nome],
      );
      if (!temDono) continue;
      const [linha] = await sql<{ linhas: number; resumo: string }>(
        servidor,
        `SELECT count(*)::int AS linhas,
                coalesce(md5(string_agg(md5(t::text), '' ORDER BY md5(t::text))), '') AS resumo
           FROM ${qualificada(nome)} AS t WHERE owner_id = $1`,
        [titular],
      );
      retrato[nome] = linha as { linhas: number; resumo: string };
    }
  }
  return retrato;
}

/** Módulo a módulo: quantas linhas havia no ponto e quais tabelas voltaram diferentes. */
export function conferirModulos(noPonto: RetratoDaConta, restaurado: RetratoDaConta) {
  return MODULOS.map((modulo) => {
    const tabelas = modulo.inventario
      .map(({ tabela }) => (tabela.includes(".") ? tabela : `public.${tabela}`))
      .filter((tabela) => noPonto[tabela]);
    const diferentes = tabelas.filter(
      (tabela) =>
        !MUDAM_NA_RESTAURACAO.has(tabela) &&
        JSON.stringify(restaurado[tabela]) !== JSON.stringify(noPonto[tabela]),
    );
    return {
      modulo: modulo.id,
      tabelas: tabelas.length,
      linhasNoPonto: tabelas.reduce((soma, tabela) => soma + (noPonto[tabela]?.linhas ?? 0), 0),
      semExemplar: tabelas.filter(
        (tabela) => !NA_OUTRA_CONTA.has(tabela) && !noPonto[tabela]?.linhas,
      ),
      diferentes,
    };
  });
}

/** Toda coluna que aponta para uma conta, fora a própria cópia: nenhuma pode citar a excluída. */
export async function restosDaConta(servidor: Servidor, titular: string) {
  const colunas = await sql<{ tabela: string; coluna: string }>(
    servidor,
    `SELECT format('%I.%I', n.nspname, c.relname) AS tabela, quote_ident(a.attname) AS coluna
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p') AND NOT a.attisdropped
        AND a.attname IN ('owner_id', 'user_id', 'userId')
        AND left(n.nspname, 3) <> 'pg_' AND n.nspname NOT IN ('recovery', 'information_schema')`,
  );
  colunas.push({ tabela: 'identity."user"', coluna: "id" });
  const restos: string[] = [];
  for (const { tabela, coluna } of colunas) {
    const [linha] = await sql<{ n: number }>(
      servidor,
      `SELECT count(*)::int AS n FROM ${tabela} WHERE ${coluna}::text = $1`,
      [titular],
    );
    if (linha?.n) restos.push(`${tabela}: ${linha.n}`);
  }
  return restos;
}

const ATIVIDADE = "activity_private.useful_activity";

/** Os dias de atividade de uma conta, um texto por linha, para comparar antes e depois. */
export async function diasDeAtividade(servidor: Servidor, titular: string): Promise<string[]> {
  const linhas = await sql<{ linha: string }>(
    servidor,
    `SELECT day::text || ' ' || series AS linha FROM ${qualificada(ATIVIDADE)} WHERE owner_id = $1`,
    [titular],
  );
  return linhas.map(({ linha }) => linha);
}

/**
 * A atividade é uma projeção: ao repor uma exclusão, o banco apura o que os recibos ainda não
 * tinham contado. Nada do ponto pode sumir, e cada linha nova tem de vir de um recibo da conta.
 */
export async function atividadeSoCompletou(
  servidor: Servidor,
  titular: string,
  noPonto: readonly string[],
): Promise<boolean> {
  const agora = new Set(await diasDeAtividade(servidor, titular));
  const semRecibo = await sql(
    servidor,
    `SELECT 1 FROM ${qualificada(ATIVIDADE)} a WHERE a.owner_id = $1 AND NOT EXISTS (
       SELECT 1 FROM public.operation_receipts r
       WHERE r.owner_id = a.owner_id AND r.activity_day = a.day)`,
    [titular],
  );
  return noPonto.every((linha) => agora.has(linha)) && semRecibo.length === 0;
}

export interface Versao {
  titular: string;
  versao: string;
  chave: string;
  resumo: string;
}

/** A lista de versões prontas, que diz quais arquivos têm de estar lá depois. */
export const listaDeVersoes = (servidor: Servidor) =>
  sql<Versao & Record<string, unknown>>(
    servidor,
    `SELECT owner_id AS titular, id AS versao, final_key AS chave,
            encode(stored_sha256, 'hex') AS resumo
       FROM stored_versions WHERE status = 'ready' ORDER BY owner_id, id`,
  );

export async function conferirArquivos(
  esperadas: readonly Versao[],
  servidor: Servidor,
  armazenamento: ReturnType<typeof criarArmazenamentoSimulado>,
) {
  const linhas = new Set(
    (await listaDeVersoes(servidor)).map((v) => `${v.versao} ${v.chave} ${v.resumo}`),
  );
  const faltando: string[] = [];
  for (const { versao, chave, resumo } of esperadas) {
    const corpo = linhas.has(`${versao} ${chave} ${resumo}`)
      ? await armazenamento.ler(chave)
      : null;
    const bytes = corpo ? Buffer.from(await new Response(corpo).arrayBuffer()) : null;
    if (!bytes || createHash("sha256").update(bytes).digest("hex") !== resumo) {
      faltando.push(versao);
    }
  }
  return { esperados: esperadas.length, presentes: esperadas.length - faltando.length, faltando };
}
