/**
 * O que foi apagado ou revogado, anotado fora do banco, junto da cópia: se o banco se perde, a
 * lista fica. Guarda só identificadores, nunca o que havia no registro.
 *
 * Restaurar reaplica a lista inteira antes de o serviço poder conectar. Repetir não muda nada.
 */
import { createHash } from "node:crypto";
import type pg from "pg";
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
  /** Registro excluído. */
  record: { table: /^[a-z_]+$/, owner_id: UUID, id: UUID, version: /^[1-9][0-9]{0,18}$/ },
} as const;

export type Exclusao = {
  [K in keyof typeof FORMATOS]: { kind: K } & { [C in keyof (typeof FORMATOS)[K]]: string };
}[keyof typeof FORMATOS];

const PASTA = "exclusoes/";
const CABECA = "cabecas/exclusoes";

interface Cabeca {
  number: number;
  digest: string | null;
}

interface Item {
  number: number;
  previous: string | null;
  occurred_at: string;
  exclusion: Exclusao;
}

export interface ListaDeExclusoes {
  nomes: string[];
  exclusoes: Exclusao[];
  resumos: string[];
}

export class ListaDeExclusoesIlegivel extends Error {}

function exigirSoIdentificadores(exclusao: Exclusao) {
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

function publicar(armazem: Armazem, numero: number, digest: string | null) {
  const cabeca: Cabeca = { number: numero, digest };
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
  if (!Number.isSafeInteger(cabeca.number) || cabeca.number < 0) {
    throw new ListaDeExclusoesIlegivel("A lista de exclusões tem uma referência inválida.");
  }
  const exclusoes: Exclusao[] = [];
  const resumos: string[] = [];
  let anterior: string | null = null;
  let ultimo: Item | undefined;
  for (const [indice, nome] of nomes.entries()) {
    const numero = indice + 1;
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
    exclusoes.push(item.exclusion);
    resumos.push(anterior);
    ultimo = item;
  }
  if (cabeca.number > nomes.length) {
    throw new ListaDeExclusoesIlegivel(
      `A lista de exclusões está incompleta. Falta o item ${nomes.length + 1}.`,
    );
  }
  if ((resumos[cabeca.number - 1] ?? null) !== cabeca.digest) {
    throw new ListaDeExclusoesIlegivel(
      `A referência da lista de exclusões diverge no item ${cabeca.number}.`,
    );
  }
  const pendente = nomes.length > cabeca.number;
  if (pendente && (!recuperarPendente || nomes.length !== cabeca.number + 1)) {
    throw new ListaDeExclusoesIlegivel(
      `A lista de exclusões tem item sem publicação a partir de ${cabeca.number + 1}.`,
    );
  }
  return { nomes, exclusoes, resumos, pendente, ultimo };
}

export function lerExclusoes(armazem: Armazem): ListaDeExclusoes {
  const { nomes, exclusoes, resumos } = lerLista(armazem);
  return { nomes, exclusoes, resumos };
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

export function registrarExclusao(armazem: Armazem, exclusao: Exclusao, quando: Date) {
  exigirSoIdentificadores(exclusao);
  const data = quando.toISOString();
  return armazem.sobTrava("exclusoes", () => {
    const { nomes, resumos, pendente, ultimo } = lerLista(armazem, true);
    const anterior = resumos.at(-1) ?? null;
    if (pendente) {
      publicar(armazem, nomes.length, anterior);
      if (
        ultimo?.occurred_at === data &&
        JSON.stringify(ultimo.exclusion) === JSON.stringify(exclusao)
      ) {
        return;
      }
    }
    const numero = nomes.length + 1;
    const item: Item = {
      number: numero,
      previous: anterior,
      occurred_at: data,
      exclusion: exclusao,
    };
    const corpo = Buffer.from(JSON.stringify(item));
    armazem.guardar(nomeDoItem(numero), corpo);
    publicar(armazem, numero, resumo(corpo));
  });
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

/** As outras tabelas com titular, das que ninguém mais aponta para as que todas apontam. */
async function tabelasDoTitular(conexao: pg.Client): Promise<string[]> {
  const { rows: tabelas } = await conexao.query(`
    SELECT table_name AS nome FROM information_schema.columns
     WHERE table_schema = 'public' AND column_name = 'owner_id' ORDER BY 1`);
  const { rows: referencias } = await conexao.query(`
    SELECT f.relname AS de, p.relname AS para
      FROM pg_constraint c
      JOIN pg_class f ON f.oid = c.conrelid JOIN pg_class p ON p.oid = c.confrelid
     WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
       AND c.conrelid <> c.confrelid`);
  let restam = tabelas.map((t) => t.nome as string).filter((t) => !DE_ARQUIVOS.includes(t));
  const ordem: string[] = [];
  while (restam.length) {
    const livres = restam.filter(
      (t) => !referencias.some((r) => r.para === t && restam.includes(r.de)),
    );
    if (!livres.length) throw new Error("Referências em círculo entre as tabelas com titular.");
    ordem.push(...livres);
    restam = restam.filter((t) => !livres.includes(t));
  }
  return ordem;
}

/** Como superusuário, com os gatilhos ligados: revogar um aparelho derruba seus tokens. */
export async function reaplicar(conexao: pg.Client, exclusoes: Exclusao[]) {
  const doTitular = await tabelasDoTitular(conexao);
  let reaplicadas = 0;
  for (const e of exclusoes) {
    let mudou = false;
    if (e.kind === "account") {
      mudou = await emTransacaoDeExclusao(conexao, async () => {
        let apagou = false;
        for (const tabela of doTitular) {
          // As entradas do Drive já saíram quando é a vez de apagar os arquivos da conta.
          if (tabela === "accounts" && (await apagarArquivos(conexao, e.owner_id, null))) {
            apagou = true;
          }
          const { rowCount } = await conexao.query(
            `DELETE FROM public."${tabela}" WHERE owner_id = $1`,
            [e.owner_id],
          );
          if (rowCount) apagou = true;
        }
        // A identidade cai em cascata; os links pendentes não têm referência à conta.
        const { rowCount } = await conexao.query('DELETE FROM identity."user" WHERE id = $1', [
          e.owner_id,
        ]);
        return apagou || Boolean(rowCount);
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
      const { rowCount } = await conexao.query(
        `DELETE FROM public."${e.table}" WHERE owner_id = $1 AND id = $2 AND version <= $3::numeric`,
        [e.owner_id, e.id, e.version],
      );
      mudou = Boolean(rowCount);
    }
    if (mudou) reaplicadas += 1;
  }
  return { reaplicadas, semEfeito: exclusoes.length - reaplicadas };
}
