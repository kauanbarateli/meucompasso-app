/**
 * Leva o banco e os arquivos para o destino. Só lê a origem e, depois de o destino confirmar,
 * apaga as chaves que levou.
 */
import { createHash, randomBytes } from "node:crypto";
import type pg from "pg";
import { type Armazem, ObjetoIlegivel } from "./armazem.ts";
import { type ArmazenamentoDaCopia, levarArquivos, listarVersoes } from "./arquivos.ts";
import { DADOS_FORA_DA_COPIA, TABELAS_DO_CATALOGO } from "./catalogo.ts";
import {
  type CausaDaFalha,
  diagnosticarBanco,
  diagnosticarLeituraDaOrigem,
  FalhaDaRecuperacao,
} from "./diagnostico.ts";
import { prepararExclusoes, resumoDaIdentidade } from "./exclusoes.ts";
import { montar } from "./montagem.ts";
import { type Conferencia, comBaseDaOficina, conferirMontagem } from "./oficina.ts";
import {
  conferirPonto,
  guardarPonto,
  type Papel,
  type Ponto,
  proximoPonto,
  recusaDaCabecaAtrasada,
  ultimoPonto,
} from "./ponto.ts";
import { conferirResumo, resumoNaConexao } from "./resumo.ts";
import { exigirLeituraDaOrigem, type Servidor } from "./servidor.ts";
import { recolher } from "./trecho.ts";

const DUMP = [
  "--format=custom",
  // Sem compressão no dump o tamanho é o que o banco mandou.
  "--compress=0",
  "--exclude-table-data=recovery.changes",
  "--exclude-table-data=recovery.state",
  ...DADOS_FORA_DA_COPIA.map((tabela) => `--exclude-table-data=${tabela}`),
];

export interface Copia {
  ponto: number;
  origem: string;
  tipo: "completa" | "trecho";
  /** Por que foi completa. Em trecho, `null`. */
  motivo: string | null;
  /** O que saiu da origem nesta cópia: o que pesa na franquia de saída. */
  bytesDoBanco: number;
  /** Linhas anotadas como mudadas e levadas. */
  mudancas: number;
  /** O que saiu do armazenamento de arquivos nesta cópia. */
  bytesDeArquivos: number;
  /** Versões que a pessoa vê e cujo conteúdo não está em lugar nenhum. */
  linhasSemArquivo: number;
  conferencia: Conferencia;
  /** Causa técnica da troca de trecho por completa, sem trecho de mensagem ou valor. */
  falhaDoTrecho: CausaDaFalha | null;
}

/** Uma cópia por vez: duas levariam as mesmas chaves e gravariam dois ramos. */
async function travar(conexao: pg.Client) {
  const { rows } = await conexao.query(
    "SELECT pg_try_advisory_lock(hashtext('recovery.copy')) AS ok",
  );
  if (!rows[0].ok) throw new Error("Já há uma cópia em andamento nesta base.");
}

async function identidadeDaOrigem(conexao: pg.Client): Promise<string> {
  const atual = await conexao.query<{ id: string }>("SELECT id FROM recovery.origin");
  if (atual.rows[0]) return atual.rows[0].id;
  const criada = await conexao.query<{ id: string }>(
    "INSERT INTO recovery.origin DEFAULT VALUES RETURNING id",
  );
  const id = criada.rows[0]?.id;
  if (!id) throw new Error("A origem não devolveu sua identidade.");
  return id;
}

async function esquema(conexao: pg.Client): Promise<string> {
  const { rows } = await conexao.query(
    "SELECT md5(string_agg(name || ' ' || checksum, ',' ORDER BY name)) AS resumo FROM migrations.applied",
  );
  return rows[0].resumo;
}

/** Os papéis do serviço, sem senha: a base nova precisa deles antes de receber permissões. */
async function papeis(conexao: pg.Client): Promise<Papel[]> {
  const { rows } = await conexao.query(`
    SELECT r.rolname AS name, r.rolcanlogin AS login, r.rolbypassrls AS bypass_rls,
           r.rolcreaterole AS create_role,
           coalesce((SELECT json_agg(json_build_object('role', g.rolname,
                       'inherit', m.inherit_option, 'set', m.set_option) ORDER BY g.rolname)
                      FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid
                      WHERE m.member = r.oid AND g.rolname LIKE 'app\\_%'), '[]') AS member_of
      FROM pg_roles r
     WHERE r.rolname LIKE 'app\\_%' OR r.rolname = current_user
     ORDER BY r.rolname`);
  return rows;
}

/** O xmin do catálogo muda até quando o gatilho volta à configuração anterior. */
async function exigirCaptura(conexao: pg.Client) {
  const protegida = await conexao.query<{ existe: boolean }>(`
    SELECT EXISTS (
      SELECT 1 FROM pg_trigger t
       WHERE t.tgrelid = ANY(ARRAY[to_regclass('identity.daily_network_key'), to_regclass('identity.password_attempt'), to_regclass('identity.password_denial'), to_regclass('identity.registration_daily_slot')])
         AND NOT t.tgisinternal AND t.tgname IN ('recovery_capture', 'recovery_truncate')
    ) OR EXISTS (
      SELECT 1 FROM recovery.changes
       WHERE schema_name = 'identity' AND table_name IN ('daily_network_key', 'password_attempt', 'password_denial', 'registration_daily_slot')
    ) AS existe`);
  if (protegida.rows[0]?.existe) {
    throw new Error("Cópia recusada: reinstale a captura para excluir dados temporários.");
  }
  const { rows } = await conexao.query<{ nome: string; captured: boolean; capture_stamp: string }>(`
    SELECT format('%s.%s', schema_name, table_name) AS nome, captured, capture_stamp
      FROM (${TABELAS_DO_CATALOGO}) catalogo
      LEFT JOIN recovery.tables USING (schema_name, table_name)
     ORDER BY schema_name, table_name`);
  const faltam = rows.filter((linha) => !linha.captured).map((linha) => linha.nome);
  if (faltam.length) {
    throw new Error(`Cópia recusada: sem anotação de mudança em ${faltam.join(", ")}.`);
  }
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
}

/** Um trecho só vale se continua o que o destino tem. Se não, diz por quê. */
async function porQueCompleta(conexao: pg.Client, anterior: Ponto | null, resumo: string) {
  if (!anterior) return "primeira cópia";
  if (anterior.schema !== resumo) return "o esquema mudou";
  const { rows } = await conexao.query("SELECT last_point FROM recovery.state");
  // Banco que voltou no tempo, destino que perdeu a ponta ou cópia interrompida.
  if (rows[0]?.last_point !== anterior.marker) return "a origem e o destino não se continuam";
  const esvaziada = await conexao.query("SELECT 1 FROM recovery.changes WHERE key IS NULL LIMIT 1");
  return esvaziada.rowCount ? "uma tabela foi esvaziada" : null;
}

const bytesRecebidos = (conexao: pg.Client) =>
  (conexao as unknown as { connection: { stream: { bytesRead: number } } }).connection.stream
    .bytesRead;

async function anotarNaOrigem(conexao: pg.Client, lidas: string[], marca: string) {
  await conexao.query("BEGIN");
  await conexao.query("SET LOCAL row_security = off");
  await conexao.query("DELETE FROM recovery.changes WHERE seq = ANY($1::bigint[])", [lidas]);
  await conexao.query(
    `INSERT INTO recovery.state (last_point) VALUES ($1)
     ON CONFLICT (only_row) DO UPDATE SET last_point = excluded.last_point`,
    [marca],
  );
  await conexao.query("COMMIT");
}

async function prepararBanco({
  origem,
  conexao,
  armazem,
  anterior,
  identidade,
  numero,
  agora,
  forcarCompleta,
}: {
  origem: Servidor;
  conexao: pg.Client;
  armazem: Armazem;
  anterior: Ponto | null;
  identidade: string;
  numero: number;
  agora: () => Date;
  forcarCompleta: string | null;
}) {
  const marca = randomBytes(8).toString("hex");
  const objeto = `${String(numero).padStart(8, "0")}-${marca}`;
  // Só conte exclusões conhecidas antes de fixar o retrato do banco.
  const listaDeExclusoes = await prepararExclusoes(armazem, anterior === null);
  const { nomes: exclusions, eventos, inicio, identidadeInicio } = listaDeExclusoes;
  const ultimoEvento = eventos.at(-1);
  const exclusion_anchor = {
    number: inicio + eventos.length,
    identity: ultimoEvento ? resumoDaIdentidade(ultimoEvento) : identidadeInicio,
  };
  // Antes do retrato: o que confirmou até aqui está nele.
  const coberto = agora().toISOString();
  await conexao.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
  await conexao.query("SET LOCAL row_security = off");
  const retrato = (await conexao.query("SELECT pg_export_snapshot() AS id")).rows[0].id;
  const captura = await exigirCaptura(conexao);
  const resumo = await esquema(conexao);
  const motivo = forcarCompleta ?? (await porQueCompleta(conexao, anterior, resumo));
  if (!motivo && anterior?.capture !== captura) {
    throw new Error("Cópia recusada: a captura mudou. Peça uma cópia completa.");
  }

  const base = {
    number: numero,
    origin: identidade,
    covered_until: coberto,
    marker: marca,
    schema: resumo,
    capture: captura,
    exclusion_anchor,
  };
  const versoes = await listarVersoes(conexao);

  if (motivo || !anterior) {
    const lidas = (
      await conexao.query<{ seq: string }>("SELECT seq FROM recovery.changes")
    ).rows.map(({ seq }) => seq);
    const roles = await papeis(conexao);
    const esperado = await resumoNaConexao(conexao);
    const dados = origem.pgDump([...DUMP, `--snapshot=${retrato}`]);
    await conexao.query("COMMIT");
    const completa = `completas/${objeto}`;
    armazem.guardar(completa, dados);
    return {
      ponto: { ...base, full: completa, segments: [], roles, exclusions, files: versoes },
      motivo,
      lidas,
      versoes,
      bytesDaCompleta: dados.length,
      conferir: (destino: pg.Client) => conferirResumo(destino, esperado),
      conferirRemocoes: undefined,
    };
  }

  const trecho = await recolher(conexao);
  await conexao.query("COMMIT");
  const nome = `trechos/${objeto}`;
  armazem.guardar(nome, trecho.conteudo);
  return {
    ponto: { ...anterior, ...base, segments: [...anterior.segments, nome], exclusions },
    motivo,
    lidas: trecho.lidas,
    versoes,
    bytesDaCompleta: 0,
    conferir: trecho.conferir,
    conferirRemocoes: trecho.conferirRemocoes,
  };
}

function causaDoCandidato(erro: unknown): CausaDaFalha {
  const causa = diagnosticarBanco(erro, "montar");
  if (causa instanceof FalhaDaRecuperacao) return { tipo: causa.passo, codigo: causa.code };
  return { tipo: "montar", codigo: causa instanceof ObjetoIlegivel ? "OBJETO_ILEGIVEL" : "FALHA" };
}

export async function copiar({
  origem,
  oficina,
  armazem,
  armazenamento,
  agora,
  completa: pedida = false,
  numeroMinimo = 1,
  confirmarNoDestino,
}: {
  origem: Servidor;
  oficina: Servidor;
  armazem: Armazem;
  armazenamento: ArmazenamentoDaCopia;
  agora: () => Date;
  /** A completa de rotina, que confere a trilha contra a origem inteira. */
  completa?: boolean;
  /** Mantém a sequência quando o acervo já descartou os pontos anteriores. */
  numeroMinimo?: number;
  /** Quando há segundo destino, só confirma a origem depois de ele abrir o ponto. */
  confirmarNoDestino?: (numero: number) => Promise<void>;
}): Promise<Copia> {
  try {
    const admin = await oficina.administrar("postgres");
    await admin.end();
  } catch {
    throw new FalhaDaRecuperacao("conectar à oficina", "OFICINA_INDISPONIVEL");
  }
  const conexao = await origem.conectar();
  let falhaDoTrecho: CausaDaFalha | undefined;
  try {
    await exigirLeituraDaOrigem(conexao);
    await travar(conexao);
    const identidade = await identidadeDaOrigem(conexao).catch((erro: unknown) => {
      throw diagnosticarLeituraDaOrigem(erro);
    });
    armazem.vincularOrigem(identidade);
    const anterior = ultimoPonto(armazem);
    const numero = Math.max(proximoPonto(armazem), numeroMinimo);
    let forcarCompleta = pedida ? "pedida" : null;
    let bytesDeArquivos = 0;

    for (;;) {
      const candidato = await prepararBanco({
        origem,
        conexao,
        armazem,
        anterior,
        identidade,
        numero,
        agora,
        forcarCompleta,
      }).catch((erro: unknown) => {
        throw diagnosticarLeituraDaOrigem(erro);
      });
      const { ponto, motivo, lidas, versoes, bytesDaCompleta, conferir, conferirRemocoes } =
        candidato;
      const levados = await levarArquivos({
        armazem,
        armazenamento,
        versoes,
        anterior: anterior?.files ?? [],
        reler: motivo !== null,
        numero,
      });
      ponto.files = levados.files;
      bytesDeArquivos += levados.bytes;

      let conferencia: Conferencia;
      try {
        conferencia = await conferirMontagem(armazem, oficina, ponto, conferir, conferirRemocoes);
      } catch (erro) {
        if (motivo) throw erro;
        falhaDoTrecho = causaDoCandidato(erro);
        forcarCompleta =
          erro instanceof FalhaDaRecuperacao && erro.code === "MAIORIA_REMOVIDA"
            ? `o trecho removia mais da metade da tabela ${erro.tabela}`
            : "o trecho não passou na conferência do destino";
        continue;
      }

      await guardarPonto(armazem, ponto, anterior?.number ?? null);
      await confirmarNoDestino?.(ponto.number);
      await anotarNaOrigem(conexao, lidas, ponto.marker);
      return {
        ponto: numero,
        origem: identidade,
        tipo: motivo ? "completa" : "trecho",
        motivo,
        bytesDoBanco: bytesRecebidos(conexao) + bytesDaCompleta,
        mudancas: lidas.length,
        bytesDeArquivos,
        linhasSemArquivo: levados.files.filter((v) => v.current && !v.object).length,
        conferencia,
        falhaDoTrecho: falhaDoTrecho ?? null,
      };
    }
  } catch (erro) {
    const falha = diagnosticarBanco(erro, "copiar");
    if (falhaDoTrecho && falha instanceof FalhaDaRecuperacao) {
      throw new FalhaDaRecuperacao(falha.passo, falha.code, falha.tabela, falhaDoTrecho);
    }
    if (falhaDoTrecho && falha instanceof Error) Object.assign(falha, { falhaDoTrecho });
    throw falha;
  } finally {
    await conexao.end();
  }
}

/**
 * O ponto do dia: junta a última completa e os trechos em uma completa nova, numa base
 * descartável do destino. A origem não é lida, e a trilha continua de onde estava.
 */
export async function consolidar({ armazem, oficina }: { armazem: Armazem; oficina: Servidor }) {
  const anterior = ultimoPonto(armazem);
  if (!anterior) throw new Error("Não há ponto de recuperação no destino.");
  const recusa = recusaDaCabecaAtrasada(armazem, anterior.number);
  if (recusa) throw new Error(recusa);
  conferirPonto(armazem, anterior);
  const numero = proximoPonto(armazem);
  const completa = `completas/${String(numero).padStart(8, "0")}-${randomBytes(8).toString("hex")}`;

  const esperado = await comBaseDaOficina(oficina, anterior.origin, async (base, dono) => {
    await montar(armazem, base, anterior, { dono });
    const conexao = await base.administrar();
    try {
      const resumo = await resumoNaConexao(conexao);
      armazem.guardar(completa, base.pgDump(DUMP, "oficina"));
      return resumo;
    } finally {
      await conexao.end();
    }
  });
  const ponto = { ...anterior, number: numero, full: completa, segments: [] };
  const conferencia = await conferirMontagem(armazem, oficina, ponto, (destino) =>
    conferirResumo(destino, esperado),
  );
  await guardarPonto(armazem, ponto, anterior.number, { conferirCabeca: true });
  return { ponto: numero, cobertoAte: anterior.covered_until, conferencia };
}
