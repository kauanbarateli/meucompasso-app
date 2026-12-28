import type { Id } from "@app/base/identificadores";
import { limparNomeDeArquivo } from "@app/base/nome-de-arquivo";
import { type Instante, instante } from "@app/base/tempo";
import type { ArmazenamentoDeArquivos } from "@app/conectores/armazenamento";
import type { Banco } from "@app/servidor/banco";
import {
  type Alteracao,
  CANAIS,
  type Campos,
  type Canal,
  type ComandoComImpedimento,
  type Contexto,
  type DeclaracaoDeTabela,
  definirServidor,
  type Entidade,
  type FonteDeBusca,
  type Impedimento,
  parteDaContaPorId,
  type RegistroMudado,
  SO_COMANDOS_E_BLOCOS,
  type Trabalho,
  type Transacao,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  type ConsultaDoDrive,
  dadosDeEntrada,
  FINALIDADES_DRIVE,
  type ItemDoDrive,
  mudancaDeEntrada,
  ORIGEM_ENVIO,
  PRAZO_LIXEIRA,
  semParametros,
} from "./contrato.ts";
import {
  type EntradaDaArvore,
  ITENS_POR_PASTA,
  itensParaExcluir,
  itensParaRestaurar,
  PROFUNDIDADE_MAXIMA,
  verificarDestino,
} from "./dominio.ts";
import {
  copiasNaExportacao,
  criarCopiaDoDrive,
  type FontesDaCopia,
  inventarioDeCopias,
  type PreparadoDaCopia,
  TIPO_DA_COPIA,
  type TrabalhoDaCopia,
} from "./lib/copia.ts";
import { consultasDoGmail, type FontesDoGmail, GMAIL_DESLIGADO } from "./lib/gmail.ts";
import { inventario } from "./lib/inventario.ts";
import {
  comandoProporEnvioGmail,
  comandosDoRascunhoGmail,
  consultaDosAnexosGmail,
  consultaDosRascunhosGmail,
  type PortasDoEnvioGmail,
} from "./lib/rascunho-gmail.ts";
import { arquivoVinculavel } from "./lib/vinculavel.ts";

const LER = "arquivos:ler";
const ESCREVER = "arquivos:escrever";
const MOTIVOS = {
  ciclo: "Escolha uma pasta de fora deste caminho.",
  destino_invalido: "Esta pasta não está disponível.",
  profundidade: "O destino ultrapassa o limite de níveis do Drive.",
  pasta_cheia: "Esta pasta atingiu o limite de itens.",
  nome_repetido: "Já existe um item com este nome na pasta.",
  na_lixeira: "Restaure o item antes de editá-lo.",
  nao_encontrado: "Item não encontrado.",
  envio_invalido: "A reserva de envio não está disponível.",
} as const;

function recusa(code: keyof typeof MOTIVOS): Impedimento {
  return { code, message: MOTIVOS[code] };
}

interface Entrada extends EntradaDaArvore {
  object_id: string | null;
  version: number;
  modified_at: Date;
  channel: Canal;
}

async function arvore({ banco, titular }: Contexto): Promise<Entrada[]> {
  return (
    await sql<Entrada>`
    SELECT e.id, e.name, e.parent_id, e.object_id, e.version, e.modified_at, e.channel, e.trash_id,
      CASE WHEN e.object_id IS NULL AND t.id IS NULL THEN 'folder' ELSE 'file' END AS kind
    FROM drive_entries e
    LEFT JOIN drive_transcripts t ON t.owner_id = e.owner_id AND t.id = e.id
    WHERE e.owner_id = ${titular}
    ORDER BY e.id
  `.execute(banco)
  ).rows;
}

async function impedimentoDeCriacao(
  contexto: Contexto,
  id: Id,
  campos: Campos,
  kind: EntradaDaArvore["kind"],
): Promise<Impedimento | null> {
  const { banco, titular } = contexto;
  if (kind === "file") {
    const reserva = await sql`
      SELECT id FROM stored_objects
      WHERE owner_id = ${titular} AND id = ${id}
        AND purpose IN ('drive_pdf', 'drive_imagem', 'drive_comum') AND current_version_id IS NULL
    `.execute(banco);
    if (!reserva.rows.length) return recusa("envio_invalido");
  }
  const novos = dadosDeEntrada.parse(campos);
  const falha = verificarDestino(await arvore(contexto), { id, ...novos, kind, trash_id: null });
  return falha ? recusa(falha) : null;
}

function planejarRestauracao(entradas: Entrada[], id: Id) {
  const ids = itensParaRestaurar(entradas, id);
  const porId = new Map(entradas.map((entrada) => [entrada.id, entrada]));
  for (const id of ids) {
    const entrada = porId.get(id);
    if (!entrada) throw new Error("Entrada de restauração ausente.");
    const falta = verificarDestino(entradas, entrada);
    if (falta) return { ids, falta };
    entrada.trash_id = null;
  }
  return { ids, falta: null };
}

async function impedimentoDeEdicao(contexto: Contexto, id: Id, campos: Campos) {
  const entradas = await arvore(contexto);
  const entrada = entradas.find((item) => item.id === id);
  if (!entrada) return recusa("nao_encontrado");
  const mudanca = mudancaDeEntrada.parse(campos);
  if (mudanca.trashed === false) {
    const { falta } = planejarRestauracao(entradas, id);
    return falta ? recusa(falta) : null;
  }
  if (entrada.trash_id !== null) return recusa("na_lixeira");
  const resultado = verificarDestino(entradas, {
    ...entrada,
    name: mudanca.name ?? entrada.name,
    parent_id: mudanca.parent_id === undefined ? entrada.parent_id : mudanca.parent_id,
  });
  return resultado ? recusa(resultado) : null;
}

function entidade(kind: EntradaDaArvore["kind"]): Entidade {
  return {
    tipo: "itemDoDrive",
    async ler({ banco, titular }, id) {
      const {
        rows: [item],
      } = await sql<Entrada>`
        SELECT name, parent_id, trash_id, version, modified_at, channel
        FROM drive_entries WHERE owner_id = ${titular} AND id = ${id}
      `.execute(banco);
      return item
        ? {
            versao: item.version,
            campos: { name: item.name, parent_id: item.parent_id, trashed: item.trash_id !== null },
            alteradoEm: item.modified_at.toISOString() as Instante,
            canal: item.channel,
          }
        : null;
    },
    async inserir({ banco, titular }, id, alteracao) {
      const { name, parent_id } = dadosDeEntrada.parse(alteracao.campos);
      const arquivo = kind === "file";
      await sql`
        INSERT INTO drive_entries (owner_id, id, parent_id, object_id, name, origin, version, modified_at, channel)
        VALUES (${titular}, ${id}, ${parent_id}, ${arquivo ? id : null}, ${name},
          ${arquivo ? ORIGEM_ENVIO : null}, ${alteracao.versao}, ${alteracao.agora}, ${alteracao.canal})
      `.execute(banco);
    },
    async atualizar(contexto, id, alteracao) {
      const { banco, titular } = contexto;
      const mudanca = mudancaDeEntrada.parse(alteracao.campos);
      if (mudanca.trashed === false) {
        const { ids } = planejarRestauracao(await arvore(contexto), id);
        await sql`
          UPDATE drive_entries SET deleted_at = NULL, trash_id = NULL, version = version + 1,
            modified_at = ${alteracao.agora}, channel = ${alteracao.canal}
          WHERE owner_id = ${titular} AND id = ANY(${ids}::uuid[])
        `.execute(banco);
        if (ids.length === 0) {
          await sql`UPDATE drive_entries SET version = ${alteracao.versao},
            modified_at = ${alteracao.agora}, channel = ${alteracao.canal}
            WHERE owner_id = ${titular} AND id = ${id}`.execute(banco);
        }
        return;
      }
      await atualizarDados(contexto, id, alteracao);
    },
    async remover(contexto, id) {
      const { banco, titular, agora } = contexto;
      const ids = itensParaExcluir(await arvore(contexto), id);
      await sql`
        WITH gesto AS (SELECT gen_random_uuid() AS id)
        UPDATE drive_entries SET deleted_at = ${agora}, trash_id = gesto.id, version = version + 1
        FROM gesto WHERE owner_id = ${titular} AND drive_entries.id = ANY(${ids}::uuid[])
      `.execute(banco);
    },
  };
}

async function atualizarDados(
  { banco, titular }: Contexto,
  id: Id,
  { campos, agora, canal, versao }: Alteracao,
) {
  const { name, parent_id } = mudancaDeEntrada.parse(campos);
  await sql`
    UPDATE drive_entries SET name = coalesce(${name ?? null}, name),
      parent_id = CASE WHEN ${parent_id !== undefined} THEN ${parent_id ?? null}::uuid ELSE parent_id END,
      modified_at = ${agora}, channel = ${canal}, version = ${versao}
    WHERE owner_id = ${titular} AND id = ${id}
  `.execute(banco);
}

const item = entidade("folder");

const criarPasta: ComandoComImpedimento = {
  acaoUtil: true,
  operacao: "criar",
  entidade: item,
  capacidade: ESCREVER,
  campos: dadosDeEntrada,
  impedimento: (contexto, id, campos) => impedimentoDeCriacao(contexto, id, campos, "folder"),
};

const registrarEnvioDoDrive: ComandoComImpedimento = {
  acaoUtil: true,
  operacao: "criar",
  entidade: entidade("file"),
  capacidade: ESCREVER,
  campos: dadosDeEntrada,
  impedimento: (contexto, id, campos) => impedimentoDeCriacao(contexto, id, campos, "file"),
};

function registrosMudados(
  entradas: readonly Entrada[],
  ids: readonly string[],
  principal?: string,
): RegistroMudado[] {
  const escolhidos = new Set(ids);
  return entradas
    .filter((entrada) => entrada.id !== principal && escolhidos.has(entrada.id))
    .map((entrada) => ({ tipo: "itemDoDrive", id: entrada.id as Id, versao: entrada.version + 1 }));
}

const editarItemDoDrive: ComandoComImpedimento = {
  acaoUtil: true,
  operacao: "editar",
  entidade: item,
  capacidade: ESCREVER,
  campos: mudancaDeEntrada,
  impedimento: impedimentoDeEdicao,
  async tambemMudam(contexto, id, campos) {
    if (mudancaDeEntrada.parse(campos).trashed !== false) return [];
    await travarDrive(contexto);
    const entradas = await arvore(contexto);
    return registrosMudados(entradas, itensParaRestaurar(entradas, id), id);
  },
  sigilosos: ["name"],
};

const excluirItemDoDrive: ComandoComImpedimento = {
  operacao: "excluir",
  entidade: item,
  capacidade: ESCREVER,
  async tambemMudam(contexto, id) {
    await travarDrive(contexto);
    const entradas = await arvore(contexto);
    return registrosMudados(entradas, itensParaExcluir(entradas, id), id);
  },
  async impedimento(contexto, id) {
    const entrada = (await arvore(contexto)).find((item) => item.id === id);
    return entrada?.trash_id ? recusa("na_lixeira") : null;
  },
};

async function apagarObjetos({ banco, titular }: Contexto, ids: string[]) {
  await sql`UPDATE stored_objects SET current_key = NULL, current_version_id = NULL, current_sequence = NULL
    WHERE owner_id = ${titular} AND id = ANY(${ids}::uuid[])`.execute(banco);
  await sql`DELETE FROM stored_versions WHERE owner_id = ${titular} AND object_id = ANY(${ids}::uuid[])`.execute(
    banco,
  );
  await sql`DELETE FROM stored_keys WHERE owner_id = ${titular} AND object_id = ANY(${ids}::uuid[])`.execute(
    banco,
  );
  await sql`DELETE FROM stored_objects WHERE owner_id = ${titular} AND id = ANY(${ids}::uuid[])`.execute(
    banco,
  );
}

export async function travarDrive({ banco, titular }: Contexto) {
  await sql`INSERT INTO change_counters (owner_id) VALUES (${titular})
    ON CONFLICT (owner_id) DO UPDATE SET last_change = change_counters.last_change`.execute(banco);
}

/** A publicação já está na transação do titular e usa a mesma trava das mudanças do Drive. */
export async function registrarTranscricaoNoDrive(
  contexto: Contexto,
  documento: { id: Id; pasta: Id; mes: string; titulo: string; json: string; bytes: number },
) {
  const { banco, titular, agora } = contexto;
  const entradas: EntradaDaArvore[] = await arvore(contexto);
  const raiz = entradas.filter((item) => item.parent_id === null && !item.trash_id);
  const nomeDaPasta = nomeDisponivel(
    raiz.filter((item) => item.kind === "file"),
    "Reuniões",
  );
  const reunioes = raiz.find((item) => chaveDoNome(item.name) === chaveDoNome(nomeDaPasta));
  async function criarPasta(name: string, parent_id: string | null) {
    const novaPasta: EntradaDaArvore = {
      id: documento.pasta,
      parent_id,
      name,
      kind: "folder",
      trash_id: null,
    };
    if (verificarDestino(entradas, novaPasta)) return false;
    await sql`
      INSERT INTO drive_entries (owner_id, id, parent_id, name, modified_at, channel)
      VALUES (${titular}, ${novaPasta.id}, ${parent_id}, ${name}, ${agora}, 'timbro')
    `.execute(banco);
    entradas.push(novaPasta);
    return true;
  }

  let pasta = reunioes?.id ?? documento.pasta;
  if (!reunioes && !(await criarPasta(nomeDaPasta, null))) return false;

  const filhosDe = (id: string) =>
    entradas.filter((item) => item.parent_id === id && !item.trash_id);
  let filhos = filhosDe(pasta);
  if (filhos.length >= 400) {
    const candidatas = filhos.flatMap((item) => {
      if (item.kind !== "folder") return [];
      const nome = chaveDoNome(item.name);
      if (nome === documento.mes) return [{ id: item.id, ordem: 1 }];
      const partes = /^(\d{4}-\d{2}) \(([1-9]\d*)\)$/.exec(nome);
      const ordem = Number(partes?.[2]);
      return partes?.[1] === documento.mes && ordem >= 2 ? [{ id: item.id, ordem }] : [];
    });
    const disponivel = candidatas
      .sort((a, b) => a.ordem - b.ordem)
      .find(({ id }) => filhosDe(id).length < ITENS_POR_PASTA);
    if (!disponivel && !(await criarPasta(nomeDisponivel(filhos, documento.mes), pasta)))
      return false;
    pasta = disponivel?.id ?? documento.pasta;
    filhos = filhosDe(pasta);
  }

  const prefixo = limparNomeDeArquivo(documento.titulo).slice(0, 230);
  const base = (prefixo.isWellFormed() ? prefixo : prefixo.slice(0, -1)).trimEnd();
  const nome = nomeDisponivel(filhos, base || "Transcrição");
  const falta = verificarDestino(entradas, {
    id: documento.id,
    parent_id: pasta,
    name: nome,
    kind: "file",
    trash_id: null,
  });
  if (falta) return false;
  await sql`
    INSERT INTO drive_entries (owner_id, id, parent_id, name, modified_at, channel)
    VALUES (${titular}, ${documento.id}, ${pasta}, ${nome}, ${agora}, 'timbro')
  `.execute(banco);
  await sql`
    INSERT INTO drive_transcripts (owner_id, id, content, stored_size)
    VALUES (${titular}, ${documento.id}, ${documento.json}::jsonb, ${documento.bytes})
  `.execute(banco);
  return true;
}

const chaveDoNome = (nome: string) => nome.normalize("NFC").trim().toLowerCase();

function nomeDisponivel(itens: readonly EntradaDaArvore[], nome: string) {
  const chaves = new Set(itens.map((item) => chaveDoNome(item.name)));
  let candidato = nome;
  for (let numero = 2; chaves.has(chaveDoNome(candidato)); numero++) {
    candidato = `${nome} (${numero})`;
  }
  return candidato;
}

/**
 * Substitui o texto no mesmo documento, sob a trava do titular já tomada pelo recebimento. Na
 * lixeira também: o endereço é o mesmo, e restaurar traz a revisão atual.
 */
export async function revisarTranscricaoNoDrive(
  { banco, titular, agora }: Contexto,
  documento: { id: string; revisao: number; json: string; bytes: number },
) {
  const { rows } = await sql<{ id: string }>`
    UPDATE drive_transcripts
       SET content = ${documento.json}::jsonb, version = ${documento.revisao}, stored_size = ${documento.bytes}
     WHERE owner_id = ${titular} AND id = ${documento.id} AND version = ${documento.revisao - 1}
     RETURNING id
  `.execute(banco);
  if (!rows[0]) return false;
  await sql`UPDATE drive_entries SET modified_at = ${agora}, channel = 'timbro'
    WHERE owner_id = ${titular} AND id = ${documento.id}`.execute(banco);
  return true;
}

/**
 * Apaga de vez o texto e a entrada das transcrições retiradas, na transação de quem retira. Sem
 * lixeira: o que a pessoa retirou não volta.
 */
export async function excluirTranscricoesDoDrive({ banco, titular }: Contexto, ids: readonly Id[]) {
  if (!ids.length) return;
  await sql`DELETE FROM drive_transcripts
    WHERE owner_id = ${titular} AND id = ANY(${[...ids]}::uuid[])`.execute(banco);
  await sql`DELETE FROM drive_entries
    WHERE owner_id = ${titular} AND id = ANY(${[...ids]}::uuid[])`.execute(banco);
}

/** Os identificadores das falas guardadas, para saber quais somem numa revisão. */
export async function falasDaTranscricaoNoDrive(banco: Transacao, titular: Id, id: string) {
  const { rows } = await sql<{ id: string }>`
    SELECT fala->>'id' AS id FROM drive_transcripts t
    CROSS JOIN LATERAL jsonb_array_elements(t.content->'utterances') AS fala
    WHERE t.owner_id = ${titular} AND t.id = ${id}
  `.execute(banco);
  return rows.map((fala) => fala.id);
}

/** Documentos ativos para a fonte de busca de Reuniões, sempre no retrato do titular. */
export async function transcricoesParaBusca(
  contexto: Contexto,
  ids: readonly Id[],
  travar = false,
  incluirLixeira = false,
) {
  if (!ids.length) return [];
  const { rows } = await sql<{
    id: Id;
    nome: string;
    version: number;
    modified_at: Date;
    content: {
      speakers: { id: string; label: string }[];
      utterances: { id: Id; speakerId: string; startMs: number; text: string }[];
    };
  }>`SELECT t.id, t.version, t.content, e.name AS nome, e.modified_at
    FROM drive_transcripts t JOIN drive_entries e ON e.owner_id=t.owner_id AND e.id=t.id
    WHERE t.owner_id=${contexto.titular} AND t.id=ANY(${[...ids]}::uuid[])
      AND (${incluirLixeira} OR e.trash_id IS NULL)
    ${travar ? sql`FOR UPDATE OF t` : sql``}`.execute(contexto.banco);
  return rows;
}

/** As revisões ativas, sem carregar falas, para filtrar antes do limite da busca. */
export async function revisoesAtivasParaBusca({ banco, titular }: Contexto, ids: readonly Id[]) {
  if (!ids.length) return new Map<Id, number>();
  const { rows } = await sql<{
    id: Id;
    version: number;
  }>`SELECT t.id, t.version FROM drive_transcripts t
    JOIN drive_entries e ON e.owner_id=t.owner_id AND e.id=t.id
    WHERE t.owner_id=${titular} AND t.id=ANY(${[...ids]}::uuid[]) AND e.trash_id IS NULL`.execute(
    banco,
  );
  return new Map(rows.map(({ id, version }) => [id, version]));
}

/** Lê apenas um documento ativo do titular; não devolve texto na listagem. */
export async function cabecalhoDaTranscricao(banco: Transacao, titular: Id, id: string) {
  const { rows } = await sql<{ dados: unknown }>`
    SELECT jsonb_build_object(
      'title', t.content->'title', 'revision', t.version, 'startedAt', t.content->'startedAt',
      'durationMs', t.content->'durationMs', 'speakers', t.content->'speakers'
    ) AS dados
    FROM drive_transcripts t JOIN drive_entries e ON e.owner_id = t.owner_id AND e.id = t.id
    WHERE t.owner_id = ${titular} AND t.id = ${id} AND e.trash_id IS NULL
  `.execute(banco);
  return rows[0]?.dados ?? null;
}

/** Revisão sem o conteúdo, usada para recusar um pedido preparado sobre outra versão. */
export async function revisaoDaTranscricao(banco: Transacao, titular: Id, id: string) {
  const { rows } = await sql<{ revision: number }>`
    SELECT t.version AS revision FROM drive_transcripts t
    JOIN drive_entries e ON e.owner_id=t.owner_id AND e.id=t.id
    WHERE t.owner_id=${titular} AND t.id=${id} AND e.trash_id IS NULL
  `.execute(banco);
  return rows[0] ?? null;
}

/** Porta do Drive para uma fonte autorizada: documento ativo somente do titular. */
export async function transcricaoParaIa(banco: Transacao, titular: Id, id: string) {
  const { rows } = await sql<{ revision: number; utterances: { id: string; text: string }[] }>`
    SELECT (t.content->>'revision')::integer AS revision, t.content->'utterances' AS utterances
    FROM drive_transcripts t JOIN drive_entries e ON e.owner_id = t.owner_id AND e.id = t.id
    WHERE t.owner_id = ${titular} AND t.id = ${id} AND e.trash_id IS NULL
  `.execute(banco);
  return rows[0] ?? null;
}

export interface TranscricaoLida {
  revision: number;
  title: string;
  startedAt: string;
  speakers: { id: string; label: string; labelStatus: "provisional" | "suggested" | "confirmed" }[];
  utterances: { id: string; speakerId: string; text: string }[];
}

/** A transcrição fora da lixeira, com quem disse cada fala, para o que se propõe a partir dela. */
export async function lerTranscricaoInteira(
  banco: Transacao,
  titular: Id,
  id: string,
): Promise<TranscricaoLida | null> {
  const { rows } = await sql<TranscricaoLida>`
    SELECT (t.content->>'revision')::integer AS revision, e.name AS title,
      t.content->>'startedAt' AS "startedAt", t.content->'speakers' AS speakers,
      t.content->'utterances' AS utterances
    FROM drive_transcripts t JOIN drive_entries e ON e.owner_id = t.owner_id AND e.id = t.id
    WHERE t.owner_id = ${titular} AND t.id = ${id} AND e.trash_id IS NULL
  `.execute(banco);
  return rows[0] ?? null;
}

/** Cada página cabe na ponte, inclusive quando uma fala ocupa o corpo inteiro da publicação. */
export async function trechosDaTranscricaoNoDrive(
  banco: Transacao,
  titular: Id,
  id: string,
  offset: number,
) {
  const existe = await cabecalhoDaTranscricao(banco, titular, id);
  if (!existe) return null;
  // Uma consulta só: os blocos e a revisão deles saem do mesmo retrato.
  const { rows } = await sql<{ bloco: unknown; revisao: number }>`
    WITH documento AS (
      SELECT t.content, t.version FROM drive_transcripts t
      JOIN drive_entries e ON e.owner_id = t.owner_id AND e.id = t.id
      WHERE t.owner_id = ${titular} AND t.id = ${id} AND e.trash_id IS NULL
    ), trechos AS (
      SELECT (fala.valor->>'startMs')::bigint AS tempo, 0 AS classe, fala.ordem, parte.numero AS parte,
        jsonb_build_object(
          'kind', 'fala', 'id', fala.valor->'id', 'speakerId', fala.valor->'speakerId',
          'startMs', fala.valor->'startMs', 'endMs', fala.valor->'endMs', 'flags', fala.valor->'flags',
          'text', substring(fala.valor->>'text' FROM parte.numero * 8192 + 1 FOR 8192),
          'part', parte.numero, 'parts', greatest(1, (char_length(fala.valor->>'text') + 8191) / 8192)
        ) AS bloco
      FROM documento d CROSS JOIN LATERAL jsonb_array_elements(d.content->'utterances')
        WITH ORDINALITY AS fala(valor, ordem)
      CROSS JOIN LATERAL generate_series(0, greatest(0, (char_length(fala.valor->>'text') - 1) / 8192)) AS parte(numero)
      UNION ALL
      SELECT (lacuna.valor->>'startMs')::bigint, 1, lacuna.ordem, 0,
        jsonb_build_object('kind', 'lacuna', 'startMs', lacuna.valor->'startMs',
          'endMs', lacuna.valor->'endMs', 'gapKind', lacuna.valor->'kind')
      FROM documento d CROSS JOIN LATERAL jsonb_array_elements(d.content->'gaps')
        WITH ORDINALITY AS lacuna(valor, ordem)
    )
    SELECT bloco, (SELECT version FROM documento) AS revisao FROM trechos
    ORDER BY tempo, classe, ordem, parte OFFSET ${offset} LIMIT 201
  `.execute(banco);
  const items: unknown[] = [];
  let bytes = 0;
  for (const { bloco } of rows) {
    const serializado = JSON.stringify(bloco);
    if (serializado === undefined) throw new Error("Bloco de transcrição inválido.");
    const tamanho = Buffer.byteLength(serializado, "utf8") + 1;
    if (items.length >= 200 || bytes + tamanho > 700_000) break;
    items.push(bloco);
    bytes += tamanho;
  }
  if (rows.length && !items.length) throw new Error("Trecho acima do limite da ponte.");
  return {
    // Depois do último bloco não há linha que a traga: vale a do cabeçalho.
    revision: rows[0]?.revisao ?? (existe as { revision: number }).revision,
    items,
    nextOffset: items.length < rows.length ? offset + items.length : null,
  };
}

export interface TranscricaoNoDrive {
  id: Id;
  nome: string;
  naLixeira: boolean;
  iniciadaEm: string | null;
}

const COLUNAS_DA_TRANSCRICAO = sql`
  e.id, e.name AS nome, e.trash_id IS NOT NULL AS "naLixeira",
  t.content->>'startedAt' AS "iniciadaEm"
`;

/** Só o nome e o começo de cada transcrição fora da lixeira, das mais recentes para as antigas. */
export async function listarTranscricoesDoDrive({ banco, titular }: Contexto, limite: number) {
  const { rows } = await sql<TranscricaoNoDrive>`
    SELECT ${COLUNAS_DA_TRANSCRICAO}
    FROM drive_transcripts t JOIN drive_entries e ON e.owner_id = t.owner_id AND e.id = t.id
    WHERE t.owner_id = ${titular} AND e.trash_id IS NULL
    ORDER BY e.modified_at DESC, e.id LIMIT ${limite}
  `.execute(banco);
  return rows;
}

/** As pedidas que ainda existem, inclusive as da lixeira. */
export async function lerTranscricoesDoDrive({ banco, titular }: Contexto, ids: readonly Id[]) {
  if (!ids.length) return [];
  const { rows } = await sql<TranscricaoNoDrive>`
    SELECT ${COLUNAS_DA_TRANSCRICAO}
    FROM drive_transcripts t JOIN drive_entries e ON e.owner_id = t.owner_id AND e.id = t.id
    WHERE t.owner_id = ${titular} AND t.id = ANY(${[...ids]}::uuid[])
  `.execute(banco);
  return rows;
}

export async function existeTranscricaoNoDrive(banco: Transacao, titular: Id, id: string) {
  const { rows } = await sql`
    SELECT id FROM drive_transcripts WHERE owner_id = ${titular} AND id = ${id}
  `.execute(banco);
  return rows.length === 1;
}

async function agendarRemocoes(
  { banco, titular, agora }: Contexto,
  chaves: string[] | null,
  modo: "apagadas" | "aguardando" | "vencidas",
) {
  await sql`
    WITH prazos AS MATERIALIZED (
      SELECT * FROM storage_private.prazos_de_remocao(
        ${chaves}::uuid[], ${modo === "vencidas" ? agora : null}::timestamptz
      )
    ), pendentes AS (
      UPDATE jobs j SET run_at = p.prazo FROM prazos p
      WHERE j.entity_id = p.storage_key AND j.ctid IN (
        SELECT fila.ctid FROM jobs fila JOIN prazos prazo ON prazo.storage_key = fila.entity_id
        WHERE ${modo === "apagadas"} AND fila.owner_id = ${titular}
          AND fila.kind = 'arquivos' AND fila.entity_type = 'chave' AND fila.status = 'pending'
          AND coalesce(fila.run_at, fila.created_at) < prazo.prazo
        FOR UPDATE OF fila SKIP LOCKED
      )
    )
    INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at, run_at)
    -- Uma espera já reconhecida dá margem à diferença entre o relógio do serviço e o do banco.
    SELECT ${titular}, gen_random_uuid(), 'arquivos', 'chave', p.storage_key, ${agora},
      p.prazo + CASE WHEN ${modo === "aguardando"} THEN interval '5 seconds' ELSE interval '0' END
    FROM prazos p WHERE NOT EXISTS (
      SELECT 1 FROM jobs j WHERE j.owner_id = ${titular}
        AND j.kind = 'arquivos' AND j.entity_type = 'chave' AND j.entity_id = p.storage_key
        AND (j.status = 'pending' OR (${modo !== "aguardando"} AND j.status = 'running'))
    )
  `.execute(banco);
}

async function apagarItens(contexto: Contexto, modo: "tudo" | "lixeira", corte: Instante | null) {
  const { banco, titular } = contexto;
  await travarDrive(contexto);
  await sql`
    DELETE FROM drive_transcripts t USING drive_entries e
    WHERE t.owner_id = ${titular} AND e.owner_id = t.owner_id AND e.id = t.id
      AND (${modo} = 'tudo' OR (e.deleted_at IS NOT NULL AND (${corte}::timestamptz IS NULL OR e.deleted_at <= ${corte})))
  `.execute(banco);
  const apagados = await sql<{ object_id: string | null }>`
    DELETE FROM drive_entries WHERE owner_id = ${titular}
      AND (${modo === "tudo"} OR (deleted_at IS NOT NULL AND (${corte}::timestamptz IS NULL OR deleted_at <= ${corte})))
    RETURNING object_id
  `.execute(banco);
  const ids = apagados.rows.flatMap(({ object_id }) => (object_id === null ? [] : [object_id]));
  if (modo === "tudo") {
    const restantes = await sql<{ id: string }>`
      SELECT id FROM stored_objects WHERE owner_id = ${titular} AND purpose IN ('drive_pdf', 'drive_imagem', 'drive_comum')
    `.execute(banco);
    await apagarObjetos(
      contexto,
      restantes.rows.map(({ id }) => id),
    );
  } else if (ids.length > 0) {
    const chaves = await sql<{ storage_key: string }>`
      SELECT storage_key
      FROM stored_keys WHERE owner_id = ${titular} AND object_id = ANY(${ids}::uuid[])
    `.execute(banco);
    // Os gatilhos gravam o prazo definitivo ao desvincular as chaves.
    await apagarObjetos(contexto, ids);
    await agendarRemocoes(
      contexto,
      chaves.rows.map(({ storage_key }) => storage_key),
      "apagadas",
    );
  }
}

const esvaziarLixeiraDoDrive: ComandoComImpedimento = {
  operacao: "excluir",
  // Apaga de vez: cliente de fora só leva para a lixeira.
  soNoAplicativo: true,
  entidade: {
    ...item,
    remover: (contexto) => apagarItens(contexto, "lixeira", null),
  },
  async tambemMudam(contexto, id) {
    await travarDrive(contexto);
    const entradas = await arvore(contexto);
    return registrosMudados(
      entradas,
      entradas.filter((entrada) => entrada.trash_id !== null).map((entrada) => entrada.id),
      id,
    );
  },
  async impedimento(contexto, id) {
    const entrada = (await arvore(contexto)).find((item) => item.id === id);
    return entrada?.trash_id ? null : recusa("nao_encontrado");
  },
};

async function carregarDrive({ banco, titular }: Contexto): Promise<ConsultaDoDrive> {
  const itens = await sql<ItemDoDrive>`
    SELECT e.id, e.parent_id, e.name,
      CASE WHEN t.id IS NOT NULL THEN 'timbro' ELSE e.origin END AS origin,
      e.version, e.trash_id, e.deleted_at,
      e.deleted_at + ${PRAZO_LIXEIRA} * interval '24 hours' AS expires_at,
      CASE WHEN e.object_id IS NULL AND t.id IS NULL THEN 'folder' ELSE 'file' END AS kind,
      CASE WHEN e.object_id IS NULL OR v.id IS NOT NULL THEN 'ready' ELSE 'pending' END AS status,
      CASE WHEN t.id IS NOT NULL THEN 'application/json' ELSE v.media_type END AS media_type, greatest(e.modified_at, v.finished_at) AS modified_at
    FROM drive_entries e
    LEFT JOIN drive_transcripts t ON t.owner_id = e.owner_id AND t.id = e.id
    LEFT JOIN stored_objects o ON o.owner_id = e.owner_id AND o.id = e.object_id
    LEFT JOIN stored_versions v ON v.owner_id = o.owner_id AND v.id = o.current_version_id
    WHERE e.owner_id = ${titular}
    ORDER BY CASE WHEN t.id IS NOT NULL THEN (t.content->>'startedAt')::timestamptz END DESC NULLS LAST, e.name, e.id
  `.execute(banco);
  const {
    rows: [uso],
  } = await sql<{ total_bytes: string; trash_bytes: string }>`
    SELECT coalesce(sum(stored_size), 0) AS total_bytes,
      coalesce(sum(stored_size) FILTER (WHERE trash_id IS NOT NULL), 0) AS trash_bytes
    FROM (
      SELECT v.stored_size, e.trash_id FROM drive_entries e
      JOIN stored_versions v ON v.owner_id = e.owner_id AND v.object_id = e.object_id AND v.status = 'ready'
      JOIN stored_keys k ON k.owner_id = v.owner_id AND k.storage_key = v.final_key AND k.removed_at IS NULL
      WHERE e.owner_id = ${titular}
      UNION ALL
      SELECT t.stored_size, e.trash_id FROM drive_entries e
      JOIN drive_transcripts t ON t.owner_id = e.owner_id AND t.id = e.id
      WHERE e.owner_id = ${titular}
    ) guardados
  `.execute(banco);
  return {
    items: itens.rows,
    total_bytes: Number(uso?.total_bytes),
    trash_bytes: Number(uso?.trash_bytes),
  };
}

type ResultadoDaRemocao = "dispensada" | "aguardar" | "removida";

function trabalhoDeRemocao(
  banco: Banco,
  armazenamento: ArmazenamentoDeArquivos,
): Trabalho<ResultadoDaRemocao> {
  return {
    async preparar({ id }, ler) {
      const titular = await ler(async (contexto) => contexto.titular);
      const estado = await banco.comoPessoa(
        titular,
        async (transacao) =>
          (
            await sql<{ estado: string }>`
          SELECT storage_private.reclamar_remocao(${id}::uuid) AS estado
        `.execute(transacao)
          ).rows[0]?.estado,
      );
      if (estado === "aguardar") return estado;
      if (estado !== "reclamada") return "dispensada";
      await armazenamento.remover(id);
      return "removida";
    },
    async gravar(contexto, { id }, _acoes, resultado) {
      if (resultado === "removida") {
        await sql`SELECT storage_private.confirmar_remocao(${id}::uuid)`.execute(contexto.banco);
      } else if (resultado === "aguardar") {
        await travarDrive(contexto);
        await agendarRemocoes(contexto, [id], "aguardando");
      }
    },
  };
}

type Remocao = Trabalho<ResultadoDaRemocao>;

/** A fila é uma por módulo: o tipo do alvo diz qual dos dois executa. */
function comACopia(remocao: Remocao, copia: TrabalhoDaCopia, daCopia: (tipo: string) => boolean) {
  const trabalho: Trabalho<ResultadoDaRemocao | PreparadoDaCopia> = {
    // A cópia espera o Drive por até 90 s, e ele pode emudecer.
    dividePorPessoa: true,
    async preparar(alvo, ler) {
      if (daCopia(alvo.tipo)) return (await copia.preparar?.(alvo, ler)) as PreparadoDaCopia;
      return (await remocao.preparar?.(alvo, ler)) as ResultadoDaRemocao;
    },
    async gravar(contexto, alvo, acoes, preparado) {
      if (daCopia(alvo.tipo))
        return copia.gravar(contexto, alvo, acoes, preparado as PreparadoDaCopia);
      return remocao.gravar(contexto, alvo, acoes, preparado as ResultadoDaRemocao);
    },
  };
  return { ...trabalho, desistir: copia.desistir };
}

async function lerEntradaDeArquivo(banco: Transacao, titular: Id, objeto: Id) {
  const { rows } = await sql<{ nome: string; cancelada: boolean }>`
    SELECT name AS nome, trash_id IS NOT NULL AS cancelada FROM drive_entries
    WHERE owner_id = ${titular} AND object_id = ${objeto}
  `.execute(banco);
  return rows[0] ?? null;
}

const inventarioDeTranscricoes: DeclaracaoDeTabela = {
  tabela: "public.drive_transcripts",
  colunas: {
    owner_id: "identificacao",
    id: "tecnico",
    version: "tecnico",
    content: "texto",
    stored_size: "tecnico",
  },
  guarda: "O texto autorizado da reunião, os falantes e os tempos das falas e lacunas.",
  para: "Guardar a transcrição da reunião no Drive.",
  prazo: "Enquanto estiver no Drive. A lixeira é limpa após trinta dias ou quando você a esvazia.",
  recebe: ["hospedagem", "banco"],
};
const itensNaCopia = parteDaContaPorId(
  "itens-do-drive",
  ({ banco, titular }) =>
    banco
      .selectFrom("drive_entries")
      .select([
        "id",
        "parent_id",
        "object_id",
        "name",
        "version",
        "modified_at",
        "channel",
        "trash_id",
        "deleted_at",
        sql<string>`coalesce((
          WITH RECURSIVE pastas AS (
            SELECT p.id, p.parent_id, p.name, 1 AS nivel
            FROM drive_entries p
            WHERE p.owner_id = drive_entries.owner_id AND p.id = drive_entries.parent_id
            UNION ALL
            SELECT p.id, p.parent_id, p.name, caminho.nivel + 1
            FROM drive_entries p JOIN pastas caminho ON p.id = caminho.parent_id
            WHERE p.owner_id = drive_entries.owner_id AND caminho.nivel < ${PROFUNDIDADE_MAXIMA}
          )
          SELECT string_agg(name, ' / ' ORDER BY nivel DESC) FROM pastas
        ), 'Raiz do Drive')`.as("folder_path"),
        sql<string | null>`CASE WHEN EXISTS (
          SELECT 1 FROM drive_transcripts t WHERE t.owner_id = drive_entries.owner_id AND t.id = drive_entries.id
        ) THEN 'timbro' ELSE origin END`.as("origin"),
        sql<string>`CASE WHEN object_id IS NULL AND NOT EXISTS (
          SELECT 1 FROM drive_transcripts t WHERE t.owner_id = drive_entries.owner_id AND t.id = drive_entries.id
        ) THEN 'folder' ELSE 'file' END`.as("kind"),
      ])
      .where("owner_id", "=", titular),
  "id",
  {
    data: "modified_at",
    leitura: {
      titulo: "Organização do Drive",
      arquivo: "organizacao-do-drive",
      omitir: ["parent_id", "trash_id"],
      campos: {
        name: { rotulo: "Nome atual" },
        folder_path: { rotulo: "Pasta" },
        object_id: { rotulo: "Arquivo", formato: "arquivo-da-copia" },
        kind: {
          rotulo: "Tipo",
          codigos: ["folder", "file"],
          valores: { folder: "Pasta", file: "Arquivo" },
        },
        origin: {
          rotulo: "Origem",
          codigos: [ORIGEM_ENVIO, "timbro"],
          valores: { [ORIGEM_ENVIO]: "Envio de arquivo", timbro: "Transcrição" },
        },
        modified_at: { rotulo: "Alterado em", formato: "instante" },
        deleted_at: { rotulo: "Exclusão", formato: "instante" },
        channel: {
          rotulo: "Canal da alteração",
          codigos: CANAIS,
          valores: {
            web: "Navegador",
            mac: "App do Mac",
            timbro: "Timbro",
            assistente: "Assistente",
            agente: "Agente",
            trabalho: "Trabalho em segundo plano",
          },
        },
      },
    },
  },
);

const transcricoesNaCopia = parteDaContaPorId(
  "transcricoes",
  ({ banco, titular }) =>
    banco
      .selectFrom("drive_transcripts")
      .select(["id", "version", "content", "stored_size"])
      .where("owner_id", "=", titular),
  "id",
  {
    leitura: {
      titulo: "Transcrições de reuniões",
      arquivo: "transcricoes-de-reunioes",
      campos: {
        content: { rotulo: "Transcrição autorizada" },
        stored_size: { rotulo: "Tamanho em bytes" },
      },
    },
  },
);

const rascunhosNaCopia = parteDaContaPorId(
  "rascunhos-gmail",
  ({ banco, titular }) =>
    banco
      .selectFrom("gmail_drafts")
      .select(["id", "content", "version", "changed_at"])
      .where("owner_id", "=", titular),
  "id",
  {
    leitura: {
      titulo: "Rascunhos de mensagens",
      arquivo: "rascunhos-de-mensagens",
      campos: {
        content: { rotulo: "Rascunho", protegerPlanilha: true },
        changed_at: { rotulo: "Alterado em", formato: "instante" },
      },
    },
  },
);

/** Somente arquivos ativos; a lixeira desaparece mesmo com o índice atrasado. */
const arquivosNaBusca: FonteDeBusca = {
  tipo: "arquivo",
  acompanhaTipo: "itemDoDrive",
  grupo: "Arquivos",
  ordem: 6,
  capacidade: LER,
  destino: { tela: "/drive", parametro: "arquivo" },
  async ler({ banco, titular }, ids) {
    if (!ids.length) return [];
    const { rows } = await sql<{ id: Id; name: string; origin: string | null; modified_at: Date }>`
      SELECT id, name, origin, modified_at FROM drive_entries
      WHERE owner_id=${titular} AND id=ANY(${[...ids]}::uuid[])
        AND object_id IS NOT NULL AND trash_id IS NULL`.execute(banco);
    return rows.map((linha) => ({
      id: linha.id,
      titulo: linha.name,
      texto: "",
      origem:
        linha.origin === "upload"
          ? "Enviado por você"
          : linha.origin === "timbro"
            ? "Timbro"
            : linha.origin,
      mudadoEm: instante(new Date(linha.modified_at).toISOString()),
    }));
  },
  async listar({ banco, titular }, depois, limite) {
    const { rows } = await sql<{ id: Id }>`SELECT id FROM drive_entries
      WHERE owner_id=${titular} AND object_id IS NOT NULL AND trash_id IS NULL
        AND (${depois}::uuid IS NULL OR id > ${depois}::uuid) ORDER BY id LIMIT ${limite}`.execute(
      banco,
    );
    return rows.map(({ id }) => id);
  },
};

export function criarArquivosNoServidor(opcoes?: {
  disponivel?: boolean;
  banco?: Banco;
  armazenamento?: ArmazenamentoDeArquivos;
  gmail?: FontesDoGmail;
  envioGmail?: PortasDoEnvioGmail;
  /** A cópia do Google Drive: só com banco e armazenamento (ADR 0116). */
  copia?: FontesDaCopia;
}) {
  const copia = criarCopiaDoDrive(
    { arvore, travarDrive, apagarObjetos, agendarRemocoes, recusa },
    {
      ...(opcoes?.copia && { fontes: opcoes.copia }),
      ...(opcoes?.banco && { banco: opcoes.banco }),
      ...(opcoes?.armazenamento && { armazenamento: opcoes.armazenamento }),
    },
  );
  const remocao =
    opcoes?.banco && opcoes.armazenamento
      ? trabalhoDeRemocao(opcoes.banco, opcoes.armazenamento)
      : null;
  const conferencia = copia.conferirPublicacao && {
    conferirPublicacao: copia.conferirPublicacao,
  };
  return definirServidor({
    id: "arquivos",
    // A fila do Drive só apaga o que já foi excluído: continua.
    desativacao: { ...SO_COMANDOS_E_BLOCOS, segue: async () => true },
    vinculaveis: [arquivoVinculavel],
    busca: { fontes: [arquivosNaBusca] },
    inventario: [...inventario, inventarioDeTranscricoes, inventarioDeCopias],
    rotulosDeCapacidade: {
      [LER]: "Ler o Drive",
      [ESCREVER]: "Organizar e alterar arquivos e pastas",
    },
    finalidadesDeArquivo: {
      drive_pdf: {
        ...FINALIDADES_DRIVE.drive_pdf,
        lerEntrada: lerEntradaDeArquivo,
        ...conferencia,
      },
      drive_comum: {
        ...FINALIDADES_DRIVE.drive_comum,
        lerEntrada: lerEntradaDeArquivo,
        ...conferencia,
      },
      drive_imagem: {
        ...FINALIDADES_DRIVE.drive_imagem,
        lerEntrada: lerEntradaDeArquivo,
        ...conferencia,
      },
    },
    comandos: {
      ...comandosDoRascunhoGmail,
      proporEnvioGmail: comandoProporEnvioGmail(opcoes?.envioGmail),
      criarPasta,
      registrarEnvioDoDrive,
      editarItemDoDrive,
      excluirItemDoDrive,
      esvaziarLixeiraDoDrive,
      copiarDoGoogle: copia.copiarDoGoogle,
      cancelarCopiaDoGoogle: copia.cancelarCopiaDoGoogle,
    },
    consultas: {
      rascunhosGmail: consultaDosRascunhosGmail,
      anexosParaGmail: consultaDosAnexosGmail,
      ...consultasDoGmail(opcoes?.gmail ?? GMAIL_DESLIGADO),
      ...copia.consultas,
      drive: {
        capacidade: LER,
        entrada: semParametros,
        carregar: carregarDrive,
        montar: (dados: ConsultaDoDrive) => ({
          ...dados,
          uploads_available: opcoes?.disponivel ?? false,
        }),
      },
    },
    // Um módulo, um executor: a remoção de chaves e, com a origem configurada, a cópia.
    ...(remocao && {
      trabalho: copia.trabalho ? comACopia(remocao, copia.trabalho, copia.daCopia) : remocao,
    }),
    ...(copia.trabalho && { acompanha: [TIPO_DA_COPIA] }),
    excluidos: {
      prazoEmDias: PRAZO_LIXEIRA,
      async apagarAnteriores(contexto: Contexto, corte: Instante) {
        await travarDrive(contexto);
        const { rows } = await sql<{
          id: Id;
          version: number;
        }>`SELECT id, version FROM drive_entries
          WHERE owner_id=${contexto.titular} AND deleted_at IS NOT NULL AND deleted_at <= ${corte}`.execute(
          contexto.banco,
        );
        await apagarItens(contexto, "lixeira", corte);
        await sql`DELETE FROM drive_copies WHERE owner_id = ${contexto.titular}
          AND status <> 'copiando' AND changed_at <= ${corte}`.execute(contexto.banco);
        await agendarRemocoes(contexto, null, "vencidas");
        return rows.map(({ id, version }) => ({ tipo: "itemDoDrive", id, versao: version + 1 }));
      },
    },
    dadosDaConta: {
      // As versões e os bytes já entram pela guarda comum. Aqui saem a organização e os vínculos.
      partes: [itensNaCopia, transcricoesNaCopia, copiasNaExportacao, rascunhosNaCopia],
      async exportar(contexto: Contexto) {
        const drive = await carregarDrive(contexto);
        const { banco, titular } = contexto;
        const versions = (
          await sql`
          SELECT o.id, v.id AS version_id, v.final_key AS storage_key, v.original_name,
            o.purpose, v.media_type, v.stored_size, v.stored_sha256,
            coalesce(o.current_version_id = v.id, false) AS is_current,
            CASE WHEN o.current_version_id = v.id THEN 'current' ELSE 'unverified' END AS availability
          FROM drive_entries e
          JOIN stored_objects o ON o.owner_id = e.owner_id AND o.id = e.object_id
          JOIN stored_versions v ON v.owner_id = o.owner_id AND v.object_id = o.id
          JOIN stored_keys k ON k.owner_id = v.owner_id AND k.storage_key = v.final_key AND k.removed_at IS NULL
          WHERE e.owner_id = ${titular} AND v.status = 'ready'
          ORDER BY o.id, v.sequence
        `.execute(banco)
        ).rows;
        const transcripts = (
          await sql`
          SELECT id, content FROM drive_transcripts WHERE owner_id = ${titular} ORDER BY id
        `.execute(banco)
        ).rows;
        const copies = (
          await sql`SELECT id, connection_id, format, name, status, reason, object_id, created_at,
              changed_at FROM drive_copies WHERE owner_id = ${titular} ORDER BY id`.execute(banco)
        ).rows;
        const drafts = (
          await sql`SELECT id, content, version, changed_at FROM gmail_drafts
          WHERE owner_id = ${titular} ORDER BY id`.execute(banco)
        ).rows;
        return { ...drive, versions, transcripts, copies, drafts };
      },
      async excluirDoTitular(contexto: Contexto) {
        await sql`DELETE FROM gmail_drafts WHERE owner_id = ${contexto.titular}`.execute(
          contexto.banco,
        );
        await apagarItens(contexto, "tudo", null);
        await sql`DELETE FROM drive_copies WHERE owner_id = ${contexto.titular}`.execute(
          contexto.banco,
        );
      },
    },
  });
}

export const arquivosNoServidor = criarArquivosNoServidor();

export { finalizarRascunhoGmail } from "./lib/rascunho-gmail.ts";
