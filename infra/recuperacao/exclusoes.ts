/**
 * O que foi apagado ou revogado, anotado fora do banco, junto da cópia: se o banco se perde, a
 * lista fica. Guarda só identificadores, nunca o que havia no registro.
 *
 * Restaurar reaplica a lista inteira antes de o serviço poder conectar. Repetir não muda nada.
 */
import { createHash } from "node:crypto";
import type pg from "pg";
import type { RegistroDeExclusoes } from "../../packages/conectores/exclusoes.ts";
import { type Armazem, ObjetoIlegivel } from "./armazem.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOME = /^[\w.:/-]{1,200}$/;

const FORMATOS = {
  /** Conta excluída: tudo o que é dela. */
  account: { owner_id: UUID },
  /** Sessão encerrada, com os tokens presos a ela. */
  session: { session_id: UUID },
  /** Aparelho ou agente revogado. */
  device: { owner_id: UUID, client_id: NOME },
  /** Aceite retirado de uma capacidade. */
  consent: { owner_id: UUID, client_id: NOME, capability: NOME },
  /** Autorização de IA retirada em uma versão da autorização. */
  ai_permission: { owner_id: UUID, id: UUID, version: /^[1-9][0-9]{0,9}$/ },
  /** Reunião retirada: a sessão e o documento que ela tinha, ou o nulo se nada tinha chegado. */
  meeting: { owner_id: UUID, session_id: UUID, document_id: UUID },
  /** Conversa apagada, junto das propostas ligadas a ela. */
  conversation: { owner_id: UUID, conversation_id: UUID },
  /** Registro excluído. */
  record: { table: /^[a-z_]+$/, owner_id: UUID, id: UUID, version: /^[1-9][0-9]{0,18}$/ },
} as const;

export type Exclusao = {
  [K in keyof typeof FORMATOS]: { kind: K } & { [C in keyof (typeof FORMATOS)[K]]: string };
}[keyof typeof FORMATOS];

const PASTA = "exclusoes/";
const CABECA = "cabecas/exclusoes";

interface Cabeca {
  format_version: 2;
  number: number;
  after?: number;
  after_identity: string | null;
  digest: string | null;
}

export interface EventoDeExclusao {
  occurred_at: string;
  exclusion: Exclusao;
}

interface Item extends EventoDeExclusao {
  number: number;
  previous: string | null;
}

export interface ListaDeExclusoes {
  inicio: number;
  identidadeInicio: string | null;
  nomes: string[];
  eventos: EventoDeExclusao[];
  exclusoes: Exclusao[];
  resumos: string[];
}

export class ListaDeExclusoesIlegivel extends Error {}

export function exigirSoIdentificadores(exclusao: Exclusao) {
  const { kind, ...campos } = exclusao as Record<string, unknown>;
  const formato: Record<string, RegExp> | undefined = FORMATOS[kind as Exclusao["kind"]];
  const nomes = Object.keys(formato ?? {});
  const serve =
    formato !== undefined &&
    Object.keys(campos).length === nomes.length &&
    nomes.every((c) => typeof campos[c] === "string" && formato[c]?.test(campos[c]));
  if (!serve) throw new Error(`A lista de exclusões guarda só identificadores (${String(kind)}).`);
}

const nomeDoItem = (numero: number) => `${PASTA}${String(numero).padStart(12, "0")}`;
const resumo = (corpo: Buffer) => createHash("sha256").update(corpo).digest("hex");

function publicar(
  armazem: Armazem,
  numero: number,
  digest: string | null,
  inicio = 0,
  identidadeInicio: string | null = null,
) {
  if ((inicio === 0 && identidadeInicio !== null) || (inicio > 0 && !identidadeInicio)) {
    throw new ListaDeExclusoesIlegivel("Formato sem identidade do marco de exclusões.");
  }
  const cabeca: Cabeca = {
    format_version: 2,
    number: numero,
    digest,
    after_identity: identidadeInicio,
    ...(inicio && { after: inicio }),
  };
  armazem.publicarCabeca("exclusoes", Buffer.from(JSON.stringify(cabeca)));
}

function lerComMarca(armazem: Armazem, nome: string) {
  try {
    return armazem.ler(nome);
  } catch (erro) {
    if (!(erro instanceof ObjetoIlegivel)) throw erro;
    throw new ListaDeExclusoesIlegivel(
      `A lista de exclusões está incompleta. Objeto ${nome} indisponível.`,
    );
  }
}

function lerLista(armazem: Armazem, recuperarPendente = false) {
  const cabeca = JSON.parse(lerComMarca(armazem, CABECA).toString("utf8")) as Cabeca;
  const nomes = armazem.listar(PASTA);
  const inicio = cabeca.after ?? 0;
  if (
    cabeca.format_version !== 2 ||
    (inicio === 0 && cabeca.after_identity !== null) ||
    (inicio > 0 && !/^[0-9a-f]{64}$/.test(cabeca.after_identity ?? ""))
  ) {
    throw new ListaDeExclusoesIlegivel("Formato de exclusões sem identidade do marco.");
  }
  if (
    !Number.isSafeInteger(inicio) ||
    inicio < 0 ||
    !Number.isSafeInteger(cabeca.number) ||
    cabeca.number < inicio
  ) {
    throw new ListaDeExclusoesIlegivel("A lista de exclusões tem uma referência inválida.");
  }
  const eventos: EventoDeExclusao[] = [];
  const resumos: string[] = [];
  let anterior: string | null = null;
  let ultimo: Item | undefined;
  for (const [indice, nome] of nomes.entries()) {
    const numero = inicio + indice + 1;
    if (nome !== nomeDoItem(numero)) {
      throw new ListaDeExclusoesIlegivel(
        `A lista de exclusões está incompleta. Falta o item ${numero}.`,
      );
    }
    const corpo = lerComMarca(armazem, nome);
    const item = JSON.parse(corpo.toString("utf8")) as Item;
    if (item.number !== numero || item.previous !== anterior) {
      throw new ListaDeExclusoesIlegivel(
        `A cadeia da lista de exclusões diverge no item ${numero}.`,
      );
    }
    exigirSoIdentificadores(item.exclusion);
    anterior = resumo(corpo);
    eventos.push({ occurred_at: item.occurred_at, exclusion: item.exclusion });
    resumos.push(anterior);
    ultimo = item;
  }
  const fim = inicio + nomes.length;
  if (cabeca.number > fim) {
    throw new ListaDeExclusoesIlegivel(
      `A lista de exclusões está incompleta. Falta o item ${fim + 1}.`,
    );
  }
  if ((resumos[cabeca.number - inicio - 1] ?? null) !== cabeca.digest) {
    throw new ListaDeExclusoesIlegivel(
      `A referência da lista de exclusões diverge no item ${cabeca.number}.`,
    );
  }
  const pendente = fim > cabeca.number;
  if (pendente && (!recuperarPendente || fim !== cabeca.number + 1)) {
    throw new ListaDeExclusoesIlegivel(
      `A lista de exclusões tem item sem publicação a partir de ${cabeca.number + 1}.`,
    );
  }
  return {
    inicio,
    identidadeInicio: cabeca.after_identity,
    fim,
    nomes,
    eventos,
    exclusoes: eventos.map((e) => e.exclusion),
    resumos,
    pendente,
    ultimo,
  };
}

export function lerExclusoes(armazem: Armazem): ListaDeExclusoes {
  const { inicio, identidadeInicio, nomes, eventos, exclusoes, resumos } = lerLista(armazem);
  return { inicio, identidadeInicio, nomes, eventos, exclusoes, resumos };
}

export function prepararExclusoes(armazem: Armazem, primeiroPonto: boolean) {
  return armazem.sobTrava("exclusoes", () => {
    if (
      primeiroPonto &&
      !armazem.listar(CABECA).includes(CABECA) &&
      !armazem.listar(PASTA).length
    ) {
      publicar(armazem, 0, null);
    }
    return lerExclusoes(armazem);
  });
}

/**
 * Anote cada registro excluído com a própria versão. Para um arquivo do Drive, anote
 * primeiro stored_objects e também drive_entries, ambos da mesma conta. Uma entrada
 * sem a anotação do objeto retira só a entrada e deixa os bytes elegíveis para voltar.
 * Para uma obra, anote works, cada progress_entries e cada work_notes excluída, com a
 * versão correspondente de cada registro: sem a nota anotada, a referência segura a obra e a
 * restauração recusa.
 */
export function registrarExclusao(armazem: Armazem, exclusao: Exclusao, quando: Date) {
  exigirSoIdentificadores(exclusao);
  const data = quando.toISOString();
  return armazem.sobTrava("exclusoes", () => {
    if (armazem.listar("reconciliacao/pendente").length) {
      throw new Error("Termine a reconciliação do preparo antes de anotar uma exclusão.");
    }
    const { inicio, identidadeInicio, fim, resumos, pendente, ultimo } = lerLista(armazem, true);
    const anterior = resumos.at(-1) ?? null;
    if (pendente) {
      publicar(armazem, fim, anterior, inicio, identidadeInicio);
      if (
        ultimo?.occurred_at === data &&
        JSON.stringify(ultimo.exclusion) === JSON.stringify(exclusao)
      ) {
        return;
      }
    }
    guardarEvento(
      armazem,
      fim + 1,
      anterior,
      { occurred_at: data, exclusion: exclusao },
      inicio,
      identidadeInicio,
    );
  });
}

/** A porta por onde o serviço anota uma conta antes de apagar, sobre a lista junto da cópia. */
export const registroNoArmazem = (armazem: Armazem): RegistroDeExclusoes => ({
  async registrar(exclusao, quando) {
    await registrarExclusao(armazem, exclusao, new Date(quando));
  },
});

function guardarEvento(
  armazem: Armazem,
  numero: number,
  anterior: string | null,
  evento: EventoDeExclusao,
  inicio: number,
  identidadeInicio: string | null,
) {
  const item: Item = { number: numero, previous: anterior, ...evento };
  const corpo = Buffer.from(JSON.stringify(item));
  armazem.guardar(nomeDoItem(numero), corpo);
  const digest = resumo(corpo);
  publicar(armazem, numero, digest, inicio, identidadeInicio);
  return digest;
}

export function identidadeDoEvento({ occurred_at, exclusion }: EventoDeExclusao) {
  return JSON.stringify([
    occurred_at,
    Object.entries(exclusion).sort(([a], [b]) => a.localeCompare(b)),
  ]);
}

export function resumoDaIdentidade(evento: EventoDeExclusao) {
  return resumo(Buffer.from(identidadeDoEvento(evento)));
}

/** Completa a lista local dentro da trava de exclusões, usando o acervo já autenticado. */
export function completarExclusoes(
  armazem: Armazem,
  eventos: EventoDeExclusao[],
  depoisDe?: number,
  identidadeInicio: string | null = null,
) {
  if (!armazem.listar(CABECA).includes(CABECA) && !armazem.listar(PASTA).length) {
    publicar(armazem, depoisDe ?? 0, null, depoisDe, identidadeInicio);
  }
  const lista = lerLista(armazem, true);
  if (depoisDe !== undefined && depoisDe > 0) {
    const eventoDoMarco = lista.eventos[depoisDe - lista.inicio - 1];
    const local =
      depoisDe === lista.inicio
        ? lista.identidadeInicio
        : eventoDoMarco
          ? resumoDaIdentidade(eventoDoMarco)
          : undefined;
    if (local !== identidadeInicio) {
      throw new ListaDeExclusoesIlegivel("Identidade do marco de exclusões diverge.");
    }
  }
  let novos = eventos;
  if (depoisDe !== undefined) {
    const deslocamento = depoisDe - lista.inicio;
    if (
      deslocamento < 0 ||
      deslocamento > lista.eventos.length ||
      eventos.some((evento, i) => {
        const local = lista.eventos[i + deslocamento];
        return local && identidadeDoEvento(local) !== identidadeDoEvento(evento);
      })
    ) {
      throw new ListaDeExclusoesIlegivel("A sequência do preparo diverge da lista do acervo.");
    }
    novos = eventos.slice(lista.eventos.length - deslocamento);
  }
  const conhecidas = new Set(lista.eventos.map(identidadeDoEvento));
  let anterior = lista.resumos.at(-1) ?? null;
  let numero = lista.fim;
  if (lista.pendente) publicar(armazem, numero, anterior, lista.inicio, lista.identidadeInicio);
  for (const evento of novos) {
    exigirSoIdentificadores(evento.exclusion);
    const identidade = identidadeDoEvento(evento);
    if (depoisDe === undefined && conhecidas.has(identidade)) continue;
    anterior = guardarEvento(
      armazem,
      ++numero,
      anterior,
      evento,
      lista.inicio,
      lista.identidadeInicio,
    );
    conhecidas.add(identidade);
  }
}

/** Objeto, versão e chave se citam em círculo: saem juntos, por um caminho próprio. */
const DE_ARQUIVOS = ["stored_objects", "stored_versions", "stored_keys"];

/** Tira os arquivos de uma pessoa, ou um só, com os gatilhos que põem as chaves na fila. */
async function apagarArquivos(
  conexao: pg.Client,
  titular: string,
  objeto: { id: string; version: string } | null,
  temDrive = false,
) {
  const onde = (coluna: string) => `owner_id = $1 AND ($2::uuid IS NULL OR ${coluna} = $2)`;
  const valores = [titular, objeto?.id ?? null];
  if (objeto) {
    const atual = await conexao.query(
      "SELECT id FROM stored_objects WHERE owner_id = $1 AND id = $2 AND version <= $3::numeric FOR UPDATE",
      [titular, objeto.id, objeto.version],
    );
    if (!atual.rowCount) return false;
    if (temDrive) {
      await conexao.query(`DELETE FROM drive_entries WHERE ${onde("object_id")}`, valores);
    }
  }
  await conexao.query(
    `UPDATE stored_objects SET current_version_id = NULL, current_key = NULL,
            current_sequence = NULL WHERE ${onde("id")}`,
    valores,
  );
  await conexao.query(`DELETE FROM stored_versions WHERE ${onde("object_id")}`, valores);
  await conexao.query(`DELETE FROM stored_keys WHERE ${onde("object_id")}`, valores);
  const removidos = await conexao.query(`DELETE FROM stored_objects WHERE ${onde("id")}`, valores);
  return Boolean(removidos.rowCount);
}

async function emTransacaoDeExclusao(conexao: pg.Client, apagar: () => Promise<boolean>) {
  await conexao.query("BEGIN");
  try {
    const mudou = await apagar();
    await conexao.query("COMMIT");
    return mudou;
  } catch (erro) {
    await conexao.query("ROLLBACK");
    throw erro;
  }
}

/**
 * Repõe o marcador e apaga o texto que o ponto ainda trazia. Só o documento anotado sai: o que
 * foi enviado de novo depois tem outro. O trabalho agendado limpa os derivados.
 */
async function reaplicarRetirada(
  conexao: pg.Client,
  { owner_id, session_id, document_id }: Extract<Exclusao, { kind: "meeting" }>,
) {
  const marcada = await conexao.query(
    `INSERT INTO meeting_withdrawals (owner_id, session_id, withdrawn_at, recorded_at)
     SELECT $1, $2, now(), now() WHERE EXISTS (SELECT FROM accounts WHERE owner_id = $1)
     ON CONFLICT (owner_id, session_id) DO NOTHING`,
    [owner_id, session_id],
  );
  const publicacoes = await conexao.query(
    `UPDATE meeting_publications SET withdrawn_at = now()
      WHERE owner_id = $1 AND session_id = $2 AND withdrawn_at IS NULL
        AND (document_id = $3 OR (document_id IS NULL AND NOT after_withdrawal))`,
    [owner_id, session_id, document_id],
  );
  const valores = [owner_id, document_id];
  const {
    rows: [coluna],
  } = await conexao.query<{ existe: boolean }>(`SELECT EXISTS (
    SELECT FROM information_schema.columns WHERE table_schema = 'public'
      AND table_name = 'assistant_conversations' AND column_name = 'read_transcripts'
  ) AS existe`);
  if (coluna?.existe) {
    const { rows } = await conexao.query<{ id: string }>(
      "SELECT id FROM assistant_conversations WHERE owner_id = $1 AND $2::uuid = ANY(read_transcripts)",
      valores,
    );
    const ids = rows.map(({ id }) => id);
    if (ids.length) {
      await conexao.query(
        `UPDATE external_operations SET status = 'canceled', finished_at = clock_timestamp(),
          changed_at = clock_timestamp(), changed_channel = 'trabalho', version = version + 1
          WHERE owner_id = $1 AND status = 'proposed' AND id IN
            (SELECT operation_id FROM assistant_proposals WHERE owner_id = $1
              AND conversation_id = ANY($2::uuid[]) AND state = 'pendente')`,
        [owner_id, ids],
      );
      await conexao.query(
        `DELETE FROM assistant_proposals p WHERE owner_id = $1
        AND conversation_id = ANY($2::uuid[]) AND state = 'pendente'
        AND (operation_id IS NULL OR EXISTS (SELECT 1 FROM external_operations o
          WHERE o.owner_id = p.owner_id AND o.id = p.operation_id AND o.status = 'canceled'))`,
        [owner_id, ids],
      );
      await conexao.query(
        `UPDATE assistant_proposals SET conversation_id = NULL, input = '{}'::jsonb,
        title = 'Ação de conversa retirada', dedupe_key = action
        WHERE owner_id = $1 AND conversation_id = ANY($2::uuid[])`,
        [owner_id, ids],
      );
      await conexao.query(
        "DELETE FROM assistant_conversations WHERE owner_id = $1 AND id = ANY($2::uuid[])",
        [owner_id, ids],
      );
    }
  }
  await conexao.query(
    "DELETE FROM jobs WHERE owner_id = $1 AND kind = 'reunioes' AND entity_id = $2",
    valores,
  );
  const texto = await conexao.query(
    "DELETE FROM drive_transcripts WHERE owner_id = $1 AND id = $2",
    valores,
  );
  await conexao.query("DELETE FROM drive_entries WHERE owner_id = $1 AND id = $2", valores);
  const mudou = Boolean(marcada.rowCount || publicacoes.rowCount || texto.rowCount);
  if (mudou) {
    await conexao.query(
      `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
       SELECT $1, gen_random_uuid(), 'reunioes', 'retirada', $2, now()
        WHERE EXISTS (SELECT FROM accounts WHERE owner_id = $1)`,
      [owner_id, session_id],
    );
  }
  return mudou;
}

interface TabelaDoTitular {
  /** `esquema.tabela`, como no inventário. */
  nome: string;
  /** O nome e a condição já com aspas, para o `DELETE`. `$1` é o titular. */
  alvo: string;
  onde: string;
}

/**
 * ADR 0070, "Arquivos": a fila guarda as chaves que ainda faltam remover do armazenamento.
 * Apagar a linha deixaria o arquivo lá para sempre; o gatilho da conta só desfaz o vínculo.
 */
const FICAM = ["storage_private.removal_queue"];

/**
 * ADR 0038: o gatilho da conta lê estas antes de ela sair, para os totais sem titular, e depois
 * elas saem com a conta. A marca de conta de teste apagada antes faria a conta sintética contar.
 */
const SAEM_COM_A_CONTA = [
  "public.operation_receipts",
  "activity_private.useful_activity",
  "activity_private.test_accounts",
];

/**
 * As tabelas com linha da pessoa, em qualquer esquema, das que ninguém mais aponta para as que
 * todas apontam. Saem do catálogo, pela coluna do titular ou pelo vínculo com a conta: tabela
 * nova, mesmo em esquema novo, entra sozinha.
 */
async function tabelasDoTitular(conexao: pg.Client): Promise<TabelaDoTitular[]> {
  // Só tabelas. As visões da cópia do Mac também têm titular: apagar por elas falha quando há
  // junção e, quando não há, apaga o registro fora da ordem das referências.
  const { rows: tabelas } = await conexao.query<
    Omit<TabelaDoTitular, "onde"> & { onde: string | null }
  >(`
    SELECT n.nspname || '.' || c.relname AS nome, format('%I.%I', n.nspname, c.relname) AS alvo,
           coalesce(
             (SELECT format('%I = $1', a.attname) FROM pg_attribute a
               WHERE a.attrelid = c.oid AND a.attname = 'owner_id' AND NOT a.attisdropped
                 AND a.atttypid = 'uuid'::regtype),
             (SELECT string_agg(DISTINCT format('%I = $1', a.attname), ' OR ')
                FROM pg_constraint k
                CROSS JOIN LATERAL unnest(k.conkey, k.confkey) AS par(de, para)
                JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = par.de
                JOIN pg_attribute d ON d.attrelid = k.confrelid AND d.attnum = par.para
               WHERE k.contype = 'f' AND k.conrelid = c.oid
                 AND k.confrelid = to_regclass('public.accounts') AND d.attname = 'owner_id')
           ) AS onde
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind IN ('r', 'p') AND left(n.nspname, 3) <> 'pg_'
       AND n.nspname NOT IN ('information_schema', 'migrations')
       -- Tabela de extensão é dela, não do produto.
       AND NOT EXISTS (SELECT FROM pg_depend e WHERE e.classid = 'pg_class'::regclass
             AND e.objid = c.oid AND e.deptype = 'e')
     ORDER BY 1`);
  const { rows: referencias } = await conexao.query<{ de: string; para: string }>(`
    SELECT DISTINCT fn.nspname || '.' || f.relname AS de, pn.nspname || '.' || p.relname AS para
      FROM pg_constraint k
      JOIN pg_class f ON f.oid = k.conrelid JOIN pg_namespace fn ON fn.oid = f.relnamespace
      JOIN pg_class p ON p.oid = k.confrelid JOIN pg_namespace pn ON pn.oid = p.relnamespace
     WHERE k.contype = 'f' AND k.conrelid <> k.confrelid`);
  const {
    rows: [atividade],
  } = await conexao.query<{ conserva: boolean }>(`
    SELECT EXISTS (
      SELECT FROM pg_trigger
      WHERE tgrelid = to_regclass('public.accounts')
        AND tgname = 'archive_activity_before_deletion' AND tgenabled IN ('O', 'A')
    ) AS conserva
  `);
  // Os arquivos saem à parte, por `apagarArquivos`. Com a projeção instalada, o que o gatilho da
  // conta lê fica para ele.
  const depois = [...FICAM, ...(atividade?.conserva ? SAEM_COM_A_CONTA : [])];
  let restam = tabelas.filter(
    (t): t is TabelaDoTitular =>
      t.onde !== null &&
      !depois.includes(t.nome) &&
      !DE_ARQUIVOS.some((arquivo) => t.nome === `public.${arquivo}`),
  );
  const ordem: TabelaDoTitular[] = [];
  while (restam.length) {
    const nomes = new Set(restam.map((t) => t.nome));
    const livres = restam.filter(
      (t) => !referencias.some((r) => r.para === t.nome && nomes.has(r.de)),
    );
    if (!livres.length) throw new Error("Referências em círculo entre as tabelas com titular.");
    ordem.push(...livres);
    restam = restam.filter((t) => !livres.includes(t));
  }
  return ordem;
}

async function reaplicarUma(conexao: pg.Client, e: Exclusao, tabelas: TabelaDoTitular[]) {
  // Os outros marcadores só alcançam o esquema dos módulos, pelo nome curto.
  const doTitular = tabelas
    .filter((t) => t.nome.startsWith("public."))
    .map((t) => t.nome.slice("public.".length));
  let mudou = false;
  if (e.kind === "account") {
    mudou = await emTransacaoDeExclusao(conexao, async () => {
      let apagou = false;
      for (const { nome, alvo, onde } of tabelas) {
        // As entradas do Drive já saíram quando é a vez de apagar os arquivos da conta.
        if (nome === "public.accounts" && (await apagarArquivos(conexao, e.owner_id, null))) {
          apagou = true;
        }
        const { rowCount } = await conexao.query(`DELETE FROM ${alvo} WHERE ${onde}`, [e.owner_id]);
        if (rowCount) apagou = true;
      }
      // Como na exclusão normal: os códigos curtos levam o titular no valor, sem coluna própria,
      // e o resto da identidade cai em cascata com o acesso.
      const codigos = await conexao.query(
        "DELETE FROM identity.verification WHERE position($1 in value) > 0",
        [e.owner_id],
      );
      const { rowCount } = await conexao.query('DELETE FROM identity."user" WHERE id = $1', [
        e.owner_id,
      ]);
      return apagou || Boolean(codigos.rowCount) || Boolean(rowCount);
    });
  } else if (e.kind === "session") {
    for (const tabela of ["oauthAccessToken", "oauthRefreshToken"]) {
      const { rowCount } = await conexao.query(
        `DELETE FROM identity."${tabela}" WHERE "sessionId" = $1`,
        [e.session_id],
      );
      if (rowCount) mudou = true;
    }
    const { rowCount } = await conexao.query("DELETE FROM identity.session WHERE id = $1", [
      e.session_id,
    ]);
    if (rowCount) mudou = true;
  } else if (e.kind === "device") {
    const { rowCount } = await conexao.query(
      `UPDATE identity.authorized_client SET revoked_at = now()
        WHERE owner_id = $1 AND client_id = $2 AND revoked_at IS NULL`,
      [e.owner_id, e.client_id],
    );
    mudou = Boolean(rowCount);
  } else if (e.kind === "consent") {
    const { rowCount } = await conexao.query(
      `DELETE FROM identity.approved_client_capability
        WHERE owner_id = $1 AND client_id = $2 AND capability = $3`,
      [e.owner_id, e.client_id, e.capability],
    );
    mudou = Boolean(rowCount);
  } else if (e.kind === "meeting") {
    if (!doTitular.includes("meeting_withdrawals")) {
      throw new Error("Retirada de reunião que o ponto não tem como marcar.");
    }
    mudou = await emTransacaoDeExclusao(conexao, () => reaplicarRetirada(conexao, e));
  } else if (e.kind === "conversation") {
    mudou = await emTransacaoDeExclusao(conexao, async () => {
      const valores = [e.owner_id, e.conversation_id];
      let apagou = false;
      if (doTitular.includes("assistant_conversation_withdrawals")) {
        const marca = await conexao.query(
          `INSERT INTO assistant_conversation_withdrawals (owner_id, conversation_id, withdrawn_at, recorded_at)
           SELECT $1, $2, now(), now() WHERE EXISTS (SELECT FROM accounts WHERE owner_id = $1)
           ON CONFLICT (owner_id, conversation_id) DO NOTHING`,
          valores,
        );
        apagou = Boolean(marca.rowCount);
      }
      if (doTitular.includes("assistant_proposals")) {
        const propostas = await conexao.query(
          "DELETE FROM assistant_proposals WHERE owner_id = $1 AND conversation_id = $2",
          valores,
        );
        apagou ||= Boolean(propostas.rowCount);
      }
      if (doTitular.includes("assistant_conversations")) {
        const conversa = await conexao.query(
          "DELETE FROM assistant_conversations WHERE owner_id = $1 AND id = $2",
          valores,
        );
        apagou ||= Boolean(conversa.rowCount);
      }
      return apagou;
    });
  } else if (e.kind === "ai_permission") {
    if (doTitular.includes("ai_permissions")) {
      const { rowCount } = await conexao.query(
        `UPDATE public.ai_permissions
            SET enabled = FALSE, version = $3::integer, changed_at = now(),
                changed_channel = 'trabalho'
          WHERE owner_id = $1 AND id = $2 AND version <= $3::integer AND enabled`,
        [e.owner_id, e.id, e.version],
      );
      mudou = Boolean(rowCount);
    }
  } else if (e.table === "stored_objects") {
    mudou = await emTransacaoDeExclusao(conexao, () =>
      apagarArquivos(conexao, e.owner_id, e, doTitular.includes("drive_entries")),
    );
  } else {
    if (!doTitular.includes(e.table)) {
      throw new Error(`Exclusão de uma tabela que o ponto não tem: ${e.table}.`);
    }
    if (e.table === "google_calendars") {
      return emTransacaoDeExclusao(conexao, async () => {
        const valores = [e.owner_id, e.id, e.version];
        const elegivel = await conexao.query(
          "SELECT 1 FROM google_calendars WHERE owner_id = $1 AND id = $2 AND version <= $3::numeric FOR UPDATE",
          valores,
        );
        if (!elegivel.rowCount) return false;
        for (const filha of ["google_event_loads", "google_events"]) {
          if (doTitular.includes(filha))
            await conexao.query(
              `DELETE FROM public."${filha}" WHERE owner_id = $1 AND calendar_id = $2`,
              valores.slice(0, 2),
            );
        }
        const apagado = await conexao.query(
          "DELETE FROM google_calendars WHERE owner_id = $1 AND id = $2 AND version <= $3::numeric",
          valores,
        );
        return Boolean(apagado.rowCount);
      });
    }
    if (e.table === "drive_entries") {
      return emTransacaoDeExclusao(conexao, async () => {
        const valores = [e.owner_id, e.id, e.version];
        await conexao.query(
          `UPDATE drive_entries AS filho SET parent_id = NULL
             FROM drive_entries AS pasta
            WHERE pasta.owner_id = $1 AND pasta.id = $2 AND pasta.version <= $3::numeric
              AND pasta.object_id IS NULL
              AND filho.owner_id = pasta.owner_id AND filho.parent_id = pasta.id`,
          valores,
        );
        const { rowCount } = await conexao.query(
          "DELETE FROM drive_entries WHERE owner_id = $1 AND id = $2 AND version <= $3::numeric",
          valores,
        );
        return Boolean(rowCount);
      });
    }
    const { rowCount } = await conexao.query(
      `DELETE FROM public."${e.table}" WHERE owner_id = $1 AND id = $2 AND version <= $3::numeric`,
      [e.owner_id, e.id, e.version],
    );
    mudou = Boolean(rowCount);
  }
  return mudou;
}

/** Como superusuário, com os gatilhos ligados: revogar um aparelho derruba seus tokens. */
export async function reaplicar(conexao: pg.Client, exclusoes: Exclusao[]) {
  const tabelas = await tabelasDoTitular(conexao);
  let reaplicadas = 0;
  let pendentes = exclusoes;
  while (pendentes.length) {
    const adiadas: { exclusao: Exclusao; erro: unknown }[] = [];
    for (const exclusao of pendentes) {
      try {
        if (await reaplicarUma(conexao, exclusao, tabelas)) reaplicadas += 1;
      } catch (erro) {
        if (
          exclusao.kind !== "record" ||
          !(erro instanceof Error) ||
          !("code" in erro) ||
          erro.code !== "23503"
        ) {
          throw erro;
        }
        // Outro registro anotado pode retirar a referência antes desta exclusão.
        adiadas.push({ exclusao, erro });
      }
    }
    const primeira = adiadas[0];
    if (primeira && adiadas.length === pendentes.length) throw primeira.erro;
    pendentes = adiadas.map(({ exclusao }) => exclusao);
  }
  return { reaplicadas, semEfeito: exclusoes.length - reaplicadas };
}
