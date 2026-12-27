/** A cópia pagina por identificador e fecha a fotografia reaplicando o diário desde a abertura. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { Ajv2020 } from "ajv/dist/2020.js";
import { type RawBuilder, sql } from "kysely";
import esquema from "../../../contracts/sync/v1/recebimento.schema.json" with { type: "json" };
import type { Contexto } from "../modulo.ts";

const CONTRATO = "sync/v1";
const fonte = esquema["x-copia"];
const vista = sql.table(fonte.storage_view);
/**
 * De onde a cópia sai. A primeira é a das tarefas, que todo app recebe; as outras só vão a quem
 * as pede e pode lê-las, pela consulta de cada uma.
 */
export const fontesDaCopia = fonte.sources;
const PADRAO = fontesDaCopia[0]?.entity_type as string;
const MAXIMO = 500;
const BYTES_POR_PAGINA = 700 * 1024;
// O teto conta a resposta inteira, inclusive o cursor e o identificador do pedido.
const BYTES_PARA_MUDANCAS = BYTES_POR_PAGINA - 2 * 1024;
const conferir = new Ajv2020({ strict: false }).compile<PedidoDeRecebimento>(esquema);

export interface PedidoDeRecebimento {
  contract: typeof CONTRATO;
  request_id: string;
  cursor: string | null;
  /** O que o app sabe guardar. Sem ele, o de quem só conhece tarefas. */
  types?: string[];
}

export const tiposPedidos = (pedido: PedidoDeRecebimento) => pedido.types ?? [PADRAO];

export function lerRecebimento(dados: unknown): PedidoDeRecebimento | null {
  if (!conferir(dados)) return null;
  const pedido = dados;
  return pedido.request_id.length <= 128 && (pedido.cursor?.length ?? 0) <= 1024 ? pedido : null;
}

interface ImpressaoDoDiario {
  operation_id: string;
  changed_at: string;
}

type Posicao =
  | { numero: string; fase: "varredura"; depois: string; depoisTipo?: string }
  | { numero: string; fase: "conferencia" | "diario" };

type Cursor = Posicao & {
  epoch: string;
  /** O que a carga deste cursor levou. Ausente no cursor de antes dos hábitos: só tarefas. */
  tipos?: string[];
  cabecaVista: { numero: string; impressao: ImpressaoDoDiario | null };
};

const assinar = (chave: string, titular: string, corpo: string) =>
  createHmac("sha256", chave).update(`recebimento/v1\n${titular}\n${corpo}`).digest();

function escreverCursor(chave: string, titular: string, cursor: Cursor) {
  const corpo = Buffer.from(JSON.stringify(cursor)).toString("base64url");
  return `${corpo}.${assinar(chave, titular, corpo).toString("base64url")}`;
}

function lerCursor(chave: string, titular: string, valor: string): Cursor | null {
  const [corpo, assinatura, sobra] = valor.split(".");
  if (!corpo || !assinatura || sobra !== undefined) return null;
  const recebida = Buffer.from(assinatura, "base64url");
  const esperada = assinar(chave, titular, corpo);
  if (recebida.length !== esperada.length || !timingSafeEqual(recebida, esperada)) return null;
  // Apenas envelopes deste serviço chegam aqui. O MAC também separa os titulares.
  try {
    const cursor = JSON.parse(Buffer.from(corpo, "base64url").toString()) as Cursor;
    // O cursor antigo não prova qual era a cabeça quando o registro foi lido.
    return cursor.cabecaVista ? cursor : null;
  } catch {
    return null;
  }
}

interface RegistroDaCopia {
  id: string;
  version: number;
  fields: Record<string, unknown>;
}

interface LinhaDaCopia extends RegistroDaCopia {
  entity_type: string;
}

type Mudanca =
  | {
      type: string;
      entity_id: string;
      version: number;
      operation: "upsert";
      fields: RegistroDaCopia["fields"];
    }
  | { type: string; entity_id: string; version: number; operation: "delete" };

interface LinhaDoDiario {
  change_number: string;
  entity_type: string;
  entity_id: string;
  entity_version: number;
  registro: RegistroDaCopia | null;
}

interface Leitura<T> {
  epoch: string;
  cabeca: string;
  impressao: ImpressaoDoDiario | null;
  impressao_anterior: ImpressaoDoDiario | null;
  linhas: T[];
}

function ponto(titular: string, cabecaVista: string | null) {
  // O PostgreSQL conserva a precisão do instante sem depender do fuso da sessão.
  const impressaoEm = (numero: RawBuilder<unknown>) => sql`(
    SELECT jsonb_build_object(
      'operation_id', operation_id, 'changed_at', extract(epoch FROM changed_at)::text
    )
    FROM change_log
    WHERE owner_id = ${titular} AND change_number = ${numero}
  )`;
  return sql`
    SELECT epoch::text AS epoch, diario.cabeca::text AS cabeca,
           ${impressaoEm(sql`diario.cabeca`)} AS impressao,
           ${impressaoEm(sql`${cabecaVista}::bigint`)} AS impressao_anterior
    FROM sync_meta.journal_epoch
    CROSS JOIN (
      SELECT coalesce((SELECT last_change FROM change_counters WHERE owner_id = ${titular}), 0) AS cabeca
    ) diario
  `;
}

function cursorVenceu(cursor: Cursor, leitura: Leitura<unknown>) {
  const { cabecaVista } = cursor;
  const antes = cabecaVista.impressao;
  const atual = leitura.impressao_anterior;
  return (
    cursor.epoch !== leitura.epoch ||
    BigInt(cabecaVista.numero) > BigInt(leitura.cabeca) ||
    antes?.operation_id !== atual?.operation_id ||
    antes?.changed_at !== atual?.changed_at
  );
}

async function lerRegistros(
  { banco, titular }: Contexto,
  tipos: readonly string[],
  depois: { id: string; tipo: string } | null,
  cabecaVista: string | null,
) {
  const { rows } = await sql<Leitura<LinhaDaCopia>>`
    WITH ponto AS (${ponto(titular, cabecaVista)}), pagina AS (
      SELECT id, entity_type, version, fields
      FROM ${vista}
      WHERE owner_id = ${titular}
        AND entity_type IN (${sql.join(tipos)})
        AND (${depois?.id ?? null}::uuid IS NULL
             OR (id, entity_type) > (${depois?.id ?? null}::uuid, ${depois?.tipo ?? null}::text))
      ORDER BY id, entity_type
      LIMIT ${MAXIMO + 1}
    )
    SELECT ponto.*,
           coalesce((SELECT jsonb_agg(pagina ORDER BY id, entity_type) FROM pagina), '[]') AS linhas
    FROM ponto
  `.execute(banco);
  return rows[0];
}

async function lerDiario({ banco, titular }: Contexto, { numero, cabecaVista }: Cursor) {
  const { rows } = await sql<Leitura<LinhaDoDiario>>`
    WITH ponto AS (${ponto(titular, cabecaVista.numero)}), pagina AS (
      SELECT d.change_number::text, d.entity_type, d.entity_id, d.entity_version,
             CASE WHEN t.id IS NULL THEN NULL ELSE
               jsonb_build_object('id', t.id, 'version', t.version, 'fields', t.fields)
             END AS registro
      FROM change_log d
      LEFT JOIN ${vista} t ON t.entity_type = d.entity_type
        AND t.owner_id = d.owner_id AND t.id = d.entity_id
      WHERE d.owner_id = ${titular} AND d.change_number > ${numero}::bigint
      ORDER BY d.change_number
      LIMIT ${MAXIMO + 1}
    )
    SELECT ponto.*, coalesce(
      (SELECT jsonb_agg(pagina ORDER BY change_number::bigint) FROM pagina), '[]'
    ) AS linhas
    FROM ponto
  `.execute(banco);
  return rows[0];
}

const atualizar = (type: string, { id, version, fields }: RegistroDaCopia): Mudanca => ({
  type,
  entity_id: id,
  version,
  operation: "upsert",
  fields,
});

function paginaCom<T>(linhas: T[], converter: (linha: T) => Mudanca | undefined) {
  const mudancas = new Map<string, Mudanca>();
  const lidas: T[] = [];
  let bytes = 0;
  for (const linha of linhas.slice(0, MAXIMO)) {
    const mudanca = converter(linha);
    if (mudanca) {
      bytes += Buffer.byteLength(JSON.stringify(mudanca)) + 1;
      if (bytes > BYTES_PARA_MUDANCAS) break;
      mudancas.set(mudanca.entity_id, mudanca);
    }
    lidas.push(linha);
  }
  return { lidas, changes: [...mudancas.values()] };
}

export async function paginaDeRecebimento(
  contexto: Contexto,
  pedido: PedidoDeRecebimento,
  chave: string,
  /** Os pedidos que esta sessão pode ler, na ordem das fontes. */
  tipos: readonly string[],
) {
  const { titular, agora } = contexto;
  const cursor = pedido.cursor ? lerCursor(chave, titular, pedido.cursor) : null;
  const resposta = { contract: CONTRATO, request_id: pedido.request_id, server_time: agora };
  const vencido = (epoch: string) => ({ ...resposta, status: "cursor_expired" as const, epoch });
  const pagina = (
    leitura: Leitura<unknown>,
    posicao: Posicao,
    snapshot: boolean,
    changes: Mudanca[],
    has_more: boolean,
  ) => ({
    ...resposta,
    status: "ok" as const,
    epoch: leitura.epoch,
    snapshot,
    changes,
    cursor: escreverCursor(chave, titular, {
      ...posicao,
      epoch: leitura.epoch,
      tipos: [...tipos],
      // Os registros da página podem trazer alterações posteriores à posição da varredura ou do diário.
      cabecaVista: { numero: leitura.cabeca, impressao: leitura.impressao },
    }),
    has_more,
  });

  // Passar a pedir, ou deixar de poder ler, muda o que a cópia tem: só a carga inteira conserta.
  const outrosTipos = !!cursor && String(cursor.tipos ?? [PADRAO]) !== String(tipos);

  if (!cursor || cursor.fase === "varredura") {
    const leitura = await lerRegistros(
      contexto,
      tipos,
      cursor ? { id: cursor.depois, tipo: cursor.depoisTipo ?? PADRAO } : null,
      cursor?.cabecaVista.numero ?? null,
    );
    if (!leitura) throw new Error("Época ausente.");
    const { epoch, cabeca, linhas } = leitura;
    if (pedido.cursor && (!cursor || outrosTipos || cursorVenceu(cursor, leitura)))
      return vencido(epoch);

    const { lidas, changes } = paginaCom(linhas, (linha) => atualizar(linha.entity_type, linha));
    const ultima = lidas.at(-1);
    const numero = cursor?.numero ?? cabeca;
    if (ultima && linhas.length > lidas.length) {
      const { id: depois, entity_type: depoisTipo } = ultima;
      return pagina(
        leitura,
        { numero, fase: "varredura", depois, depoisTipo },
        true,
        changes,
        true,
      );
    }
    // Uma única página leu toda a coleção e o ponto do diário no mesmo comando SQL.
    // Em várias páginas, o diário corrige o que mudou antes de o cliente publicar a carga.
    return pagina(
      leitura,
      { numero, fase: cursor ? "conferencia" : "diario" },
      true,
      changes,
      !!cursor,
    );
  }

  const leitura = await lerDiario(contexto, cursor);
  if (!leitura) throw new Error("Época ausente.");
  const { epoch, cabeca, linhas } = leitura;
  const anterior = BigInt(cursor.numero);
  const fim = BigInt(cabeca);
  if (outrosTipos || cursorVenceu(cursor, leitura)) return vencido(epoch);
  const { lidas, changes } = paginaCom(linhas, (linha) => {
    if (!tipos.includes(linha.entity_type)) return undefined;
    return linha.registro
      ? atualizar(linha.entity_type, linha.registro)
      : {
          type: linha.entity_type,
          entity_id: linha.entity_id,
          version: linha.entity_version,
          operation: "delete",
        };
  });
  // Numeração contínua descobre inclusive um buraco no meio de um diário podado.
  if (
    (anterior < fim && lidas.length === 0) ||
    lidas.some((linha, i) => BigInt(linha.change_number) !== anterior + BigInt(i + 1))
  )
    return vencido(epoch);
  const ultimo = lidas.at(-1)?.change_number ?? cursor.numero;
  const avancar = BigInt(ultimo) < fim;
  return pagina(
    leitura,
    { numero: ultimo, fase: avancar ? cursor.fase : "diario" },
    cursor.fase === "conferencia",
    changes,
    avancar,
  );
}
