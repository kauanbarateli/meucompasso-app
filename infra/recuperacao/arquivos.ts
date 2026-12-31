/**
 * Os arquivos de um ponto. A lista sai do mesmo retrato do banco: são as versões confirmadas,
 * nunca a chegada nem a chave só reservada. Cada chave é usada uma vez, então o objeto levado
 * ao destino não muda, e a cópia seguinte o aproveita.
 *
 * A linha cujo arquivo não está em lugar nenhum fica na lista sem objeto, para ser contada.
 */
import { createHash } from "node:crypto";
import type pg from "pg";
import type { ArmazenamentoDeArquivos } from "../../packages/conectores/armazenamento.ts";
import { type Armazem, ObjetoIlegivel } from "./armazem.ts";
import { identificador } from "./catalogo.ts";
import type { Exclusao } from "./exclusoes.ts";
import type { Ponto, VersaoDeArquivo } from "./ponto.ts";

/** A porta do produto não lista: sem isso não se percebe o arquivo que ficou sem linha. */
export interface ArmazenamentoDaCopia extends Pick<ArmazenamentoDeArquivos, "ler"> {
  gravar(
    entrada: Parameters<ArmazenamentoDeArquivos["gravar"]>[0] & { titular?: string },
  ): Promise<void>;
  listarObjetos(): Promise<{ chave: string; titular: string | null }[]>;
}

interface ContagemDeDivergencias {
  /** A versão que a pessoa vê, sem o conteúdo dela. */
  linhasSemArquivo: number;
  /** Versão substituída, que a fila de remoção já podia ter apagado. */
  versoesAntigasSemArquivo: number;
  /** No armazenamento, sem chave correspondente no banco restaurado. */
  arquivosSemLinha: number;
}

export interface DivergenciasDeArquivos extends ContagemDeDivergencias {
  porConta: (ContagemDeDivergencias & { owner_id: string | null })[];
}

export interface ResultadoDosArquivos extends DivergenciasDeArquivos {
  restaurados: number;
}

function contarDivergencias() {
  const vazio = (): ContagemDeDivergencias => ({
    linhasSemArquivo: 0,
    versoesAntigasSemArquivo: 0,
    arquivosSemLinha: 0,
  });
  const total = vazio();
  const contas = new Map<string | null, ContagemDeDivergencias>();
  return {
    marcar(owner_id: string | null, tipo: keyof ContagemDeDivergencias) {
      const contagem = contas.get(owner_id) ?? vazio();
      contagem[tipo] += 1;
      contas.set(owner_id, contagem);
      total[tipo] += 1;
    },
    resultado(): DivergenciasDeArquivos {
      return {
        ...total,
        porConta: [...contas].map(([owner_id, contagem]) => ({ owner_id, ...contagem })),
      };
    },
  };
}

/** O que está no destino é exatamente o que a linha descreve? */
function confere(conteudo: Buffer, versao: Pick<VersaoDeArquivo, "size" | "sha256">) {
  return (
    conteudo.length === versao.size &&
    createHash("sha256").update(conteudo).digest("hex") === versao.sha256
  );
}

function guardado(armazem: Armazem, versao: VersaoDeArquivo): Buffer | null {
  if (!versao.object) return null;
  try {
    const conteudo = armazem.ler(versao.object);
    return confere(conteudo, versao) ? conteudo : null;
  } catch (erro) {
    if (!(erro instanceof ObjetoIlegivel)) throw erro;
    return null;
  }
}

async function lerDoArmazenamento(armazenamento: ArmazenamentoDaCopia, chave: string) {
  const corpo = await armazenamento.ler(chave);
  return corpo ? Buffer.from(await new Response(corpo).arrayBuffer()) : null;
}

/** As versões confirmadas do retrato, ainda sem dizer onde está o conteúdo de cada uma. */
export async function listarVersoes(conexao: pg.Client): Promise<VersaoDeArquivo[]> {
  // Pontos anteriores ao Drive ainda não têm removed_at no banco restaurado.
  const { rows } = await conexao.query(`
    SELECT v.owner_id, v.object_id, o.version::text AS object_version,
           v.id AS version_id, v.final_key AS key,
           v.stored_size::int AS size, encode(v.stored_sha256, 'hex') AS sha256,
           coalesce(o.current_version_id = v.id, false) AS current
      FROM stored_versions v
      JOIN stored_objects o ON o.owner_id = v.owner_id AND o.id = v.object_id
      JOIN stored_keys k ON k.owner_id = v.owner_id AND k.storage_key = v.final_key
     WHERE v.status = 'ready' AND (to_jsonb(k)->>'removed_at') IS NULL
     ORDER BY v.final_key`);
  return rows.map((linha) => ({ ...linha, object: null }));
}

/**
 * Um objeto de reposição pode ter sido gravado antes de a tentativa anterior parar.
 * Só se procura outro nome se o que existe não passar na conferência.
 */
function reposicao(
  armazem: Armazem,
  versao: VersaoDeArquivo,
  noDestino: Set<string>,
  nome: string,
  numero: number,
) {
  const prefixo = `${nome}-${numero}`;
  let objeto = prefixo;
  for (let tentativa = 1; noDestino.has(objeto); tentativa += 1) {
    if (guardado(armazem, { ...versao, object: objeto })) return { objeto, existente: true };
    objeto = `${prefixo}-${tentativa}`;
  }
  return { objeto, existente: false };
}

/**
 * Leva ao destino o conteúdo que ele ainda não tem. Na cópia completa, relê o que já tem e
 * repõe o que se estragou. Devolve a lista com o objeto de cada versão.
 */
export async function levarArquivos({
  armazem,
  armazenamento,
  versoes,
  anterior,
  reler,
  numero,
}: {
  armazem: Armazem;
  armazenamento: ArmazenamentoDaCopia;
  versoes: VersaoDeArquivo[];
  anterior: VersaoDeArquivo[];
  reler: boolean;
  numero: number;
}) {
  const jaLevados = new Map(anterior.map((v) => [v.key, v.object]));
  // O objeto de uma cópia que parou antes de registrar o ponto também serve.
  const noDestino = new Set(armazem.listar("arquivos/"));
  const lista: VersaoDeArquivo[] = [];
  let bytes = 0;
  for (const versao of versoes) {
    const nome = `arquivos/${versao.key}`;
    const anterior = jaLevados.get(versao.key);
    const conhecido = anterior ?? (noDestino.has(nome) ? nome : null);
    if (
      conhecido &&
      ((!reler && conhecido === anterior) || guardado(armazem, { ...versao, object: conhecido }))
    ) {
      lista.push({ ...versao, object: conhecido });
      continue;
    }
    const livre = noDestino.has(nome)
      ? reposicao(armazem, versao, noDestino, nome, numero)
      : { objeto: nome, existente: false };
    if (livre.existente) {
      lista.push({ ...versao, object: livre.objeto });
      continue;
    }
    const conteudo = await lerDoArmazenamento(armazenamento, versao.key);
    bytes += conteudo?.length ?? 0;
    if (!conteudo || !confere(conteudo, versao)) {
      lista.push({ ...versao, object: null });
      continue;
    }
    // O destino nunca sobrescreve: a reposição de um objeto estragado ganha outro nome.
    armazem.guardar(livre.objeto, conteudo);
    lista.push({ ...versao, object: livre.objeto });
  }
  return { files: lista, bytes };
}

/** O que o ponto cita e não dá para devolver, descontando as versões alcançadas pelas exclusões. */
export async function faltasNoDestino(
  conexao: pg.Client,
  armazem: Armazem,
  ponto: Ponto,
  exclusoes: Exclusao[],
) {
  const divergencias = contarDivergencias();
  const faltantes = ponto.files.filter((versao) => !guardado(armazem, versao));
  const marcadas = exclusoes.filter(
    (e) => e.kind === "account" || (e.kind === "record" && e.table === "stored_objects"),
  );
  const excluidas = new Set<string>();
  if (faltantes.length && marcadas.length) {
    const { rows } = await conexao.query<{ key: string }>(
      `SELECT v.key
         FROM jsonb_to_recordset($1::jsonb) AS v(key text, owner_id uuid, object_id uuid, object_version numeric)
        WHERE EXISTS (
          SELECT 1 FROM jsonb_to_recordset($2::jsonb) AS e(kind text, owner_id uuid, id uuid, version numeric)
           WHERE e.owner_id = v.owner_id
             AND (e.kind = 'account' OR (e.id = v.object_id AND v.object_version <= e.version))
        )`,
      [JSON.stringify(faltantes), JSON.stringify(marcadas)],
    );
    for (const { key } of rows) excluidas.add(key);
  }
  for (const versao of faltantes) {
    if (excluidas.has(versao.key)) continue;
    divergencias.marcar(
      versao.owner_id,
      versao.current ? "linhasSemArquivo" : "versoesAntigasSemArquivo",
    );
  }
  return divergencias.resultado();
}

/**
 * Devolve ao armazenamento o conteúdo das linhas que sobraram das exclusões, e conta o que não
 * casa. Não apaga nada: o que ficou sem linha é da rotina de limpeza.
 */
export async function reporArquivos(
  conexao: pg.Client,
  armazem: Armazem,
  armazenamento: ArmazenamentoDaCopia,
  ponto: Ponto,
  /** Recebe os objetos cuja versão atual voltou com o resumo certo. */
  conferidos = new Set<string>(),
): Promise<ResultadoDosArquivos> {
  const noPonto = new Map(ponto.files.map((v) => [v.key, v]));
  const divergencias = contarDivergencias();
  let restaurados = 0;
  for (const linha of await listarVersoes(conexao)) {
    let presente = await lerDoArmazenamento(armazenamento, linha.key);
    if (!presente) {
      const versao = noPonto.get(linha.key);
      const conteudo = versao ? guardado(armazem, versao) : null;
      if (conteudo && confere(conteudo, linha)) {
        await armazenamento.gravar({
          chave: linha.key,
          titular: linha.owner_id,
          tamanho: conteudo.length,
          bytes: new Blob([new Uint8Array(conteudo)]).stream(),
        });
        presente = await lerDoArmazenamento(armazenamento, linha.key);
      }
    }
    if (presente && confere(presente, linha)) {
      restaurados += 1;
      if (linha.current) conferidos.add(`${linha.owner_id}|${linha.object_id}`);
    } else {
      divergencias.marcar(
        linha.owner_id,
        linha.current ? "linhasSemArquivo" : "versoesAntigasSemArquivo",
      );
    }
  }
  const { rows } = await conexao.query("SELECT storage_key FROM stored_keys");
  const conhecidas = new Set(rows.map((r) => r.storage_key));
  for (const { chave, titular } of await armazenamento.listarObjetos()) {
    if (!conhecidas.has(chave)) divergencias.marcar(titular, "arquivosSemLinha");
  }
  return { restaurados, ...divergencias.resultado() };
}

interface SituacaoDasReferencias {
  /** Apontam para uma versão que voltou com o resumo guardado. */
  conferidas: number;
  /** Apontam para uma versão que não voltou íntegra. */
  semConteudo: number;
  /** Apontam para um envio que não foi confirmado até o ponto. */
  semVersaoPronta: number;
}

export interface ReferenciasDeArquivos extends SituacaoDasReferencias {
  porTabela: (SituacaoDasReferencias & { tabela: string })[];
  /** Só as contas em que algo não foi conferido. */
  porConta: (Omit<SituacaoDasReferencias, "conferidas"> & { owner_id: string })[];
}

/**
 * Cada linha que aponta para um arquivo, em qualquer módulo: as tabelas saem das chaves
 * estrangeiras do catálogo, então módulo novo entra sem mudar aqui. O relatório leva só nome de
 * tabela, identificador de conta e contagem.
 */
export async function conferirReferencias(
  conexao: pg.Client,
  conferidos: ReadonlySet<string>,
): Promise<ReferenciasDeArquivos> {
  const { rows: ligacoes } = await conexao.query<{ tabela: string; dono: string; objeto: string }>(`
    SELECT format('%I.%I', n.nspname, c.relname) AS tabela,
           max(a.attname) FILTER (WHERE b.attname = 'owner_id') AS dono,
           max(a.attname) FILTER (WHERE b.attname = 'id') AS objeto
      FROM pg_constraint f
      JOIN pg_class c ON c.oid = f.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     CROSS JOIN LATERAL unnest(f.conkey, f.confkey) AS k(de, para)
      JOIN pg_attribute a ON a.attrelid = f.conrelid AND a.attnum = k.de
      JOIN pg_attribute b ON b.attrelid = f.confrelid AND b.attnum = k.para
     WHERE f.contype = 'f' AND f.confrelid = to_regclass('public.stored_objects')
       AND c.relname NOT IN ('stored_objects', 'stored_versions', 'stored_keys')
     GROUP BY f.oid, n.nspname, c.relname
     ORDER BY 1, 3`);
  const vazio = () => ({ conferidas: 0, semConteudo: 0, semVersaoPronta: 0 });
  const total = vazio();
  const tabelas = new Map<string, SituacaoDasReferencias>();
  const contas = new Map<string, SituacaoDasReferencias>();
  for (const { tabela, dono, objeto } of ligacoes) {
    const [conta, alvo] = [identificador(dono), identificador(objeto)];
    const { rows } = await conexao.query<{ owner_id: string; objeto: string; pronta: boolean }>(
      `SELECT r.${conta}::text AS owner_id, r.${alvo}::text AS objeto,
              o.current_version_id IS NOT NULL AS pronta
         FROM ${tabela} r
         JOIN public.stored_objects o ON o.owner_id = r.${conta} AND o.id = r.${alvo}`,
    );
    for (const linha of rows) {
      const situacao = !linha.pronta
        ? "semVersaoPronta"
        : conferidos.has(`${linha.owner_id}|${linha.objeto}`)
          ? "conferidas"
          : "semConteudo";
      total[situacao] += 1;
      const daTabela = tabelas.get(tabela) ?? vazio();
      daTabela[situacao] += 1;
      tabelas.set(tabela, daTabela);
      if (situacao === "conferidas") continue;
      const daConta = contas.get(linha.owner_id) ?? vazio();
      daConta[situacao] += 1;
      contas.set(linha.owner_id, daConta);
    }
  }
  return {
    ...total,
    porTabela: [...tabelas].map(([tabela, contagem]) => ({ tabela, ...contagem })),
    porConta: [...contas].map(([owner_id, { semConteudo, semVersaoPronta }]) => ({
      owner_id,
      semConteudo,
      semVersaoPronta,
    })),
  };
}
