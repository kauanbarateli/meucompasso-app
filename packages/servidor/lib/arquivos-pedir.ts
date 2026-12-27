/** Reserva uma chegada em transação curta; a assinatura acontece depois do commit. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { type Id, identificador } from "@app/base/identificadores";
import { limparNomeDeArquivo } from "@app/base/nome-de-arquivo";
import type { ArmazenamentoDeArquivos } from "@app/conectores/armazenamento";
import { sql } from "kysely";
import type { FontesDaApi } from "../api.ts";
import type { Sessao } from "../identidade.ts";
import { contaComAceite } from "./aceite.ts";
import { canonico } from "./canonico.ts";
import { exigirCotaDeArquivo } from "./cotas-conta-nova.ts";
import { LIMITES } from "./limites.ts";
import { Recusa } from "./recusa.ts";

export async function pedirArquivo(
  fontes: FontesDaApi,
  sessao: Sessao,
  corpo: Record<string, unknown>,
  armazenamento: ArmazenamentoDeArquivos,
) {
  if (
    typeof corpo.operation_id !== "string" ||
    typeof corpo.purpose !== "string" ||
    typeof corpo.name !== "string" ||
    corpo.name.length < 1 ||
    corpo.name.length > 255 ||
    typeof corpo.size !== "number" ||
    !Number.isSafeInteger(corpo.size) ||
    corpo.size < 1 ||
    typeof corpo.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(corpo.sha256)
  ) {
    throw new Recusa("invalido");
  }
  let operacao: Id;
  try {
    operacao = identificador(corpo.operation_id);
  } catch {
    throw new Recusa("invalido");
  }
  let objetoPedido = null;
  if (corpo.object_id !== undefined) {
    if (typeof corpo.object_id !== "string") throw new Recusa("invalido");
    try {
      objetoPedido = identificador(corpo.object_id);
    } catch {
      throw new Recusa("invalido");
    }
  }
  const nome = limparNomeDeArquivo(corpo.name);
  if (!nome) throw new Recusa("invalido");
  const finalidade = corpo.purpose;
  const tamanho = corpo.size;
  const sha256 = corpo.sha256;
  const resumo = createHmac("sha256", fontes.chave)
    .update(
      canonico({
        command: "pedirArquivo",
        object_id: objetoPedido,
        purpose: finalidade,
        name: nome,
        size: tamanho,
        sha256,
      }),
    )
    .digest();
  const reserva = await fontes.banco.comoPessoa(sessao.titular, async (banco) => {
    await contaComAceite(fontes, banco, sessao.titular);
    await sql`INSERT INTO change_counters (owner_id) VALUES (${sessao.titular})
      ON CONFLICT (owner_id) DO UPDATE SET last_change = change_counters.last_change`.execute(
      banco,
    );
    const guardados = await sql<{ digest: Buffer; receipt: { id: string; version_id: string } }>`
      SELECT digest, receipt FROM operation_receipts
      WHERE owner_id = ${sessao.titular} AND operation_id = ${operacao}
    `.execute(banco);
    const guardado = guardados.rows[0];
    if (guardado) {
      if (guardado.digest.length !== resumo.length || !timingSafeEqual(guardado.digest, resumo)) {
        throw new Recusa("conflito_de_recibo");
      }
      const anterior = await sql<{
        id: string;
        version_id: string;
        arrival_key: string;
        expires_at: Date;
        db_now: Date;
        status: string;
      }>`
        SELECT v.object_id AS id, v.id AS version_id, v.arrival_key, v.expires_at, v.status,
          statement_timestamp() AS db_now
        FROM stored_versions v
        WHERE v.owner_id = ${sessao.titular} AND v.id = ${guardado.receipt.version_id}
      `.execute(banco);
      if (!anterior.rows[0]) throw new Recusa("nao_encontrado");
      if (
        anterior.rows[0].status === "pending" &&
        anterior.rows[0].expires_at.getTime() <= anterior.rows[0].db_now.getTime()
      )
        throw new Recusa("envio_vencido");
      return anterior.rows[0];
    }
    // O contador, travado acima, já põe os pedidos da conta em fila. Travar a linha dela aqui
    // cruzaria com quem a segura desde a abertura e espera o contador.
    await exigirCotaDeArquivo(banco, sessao.titular, fontes.cotasDeContaNova?.() ?? null, tamanho);
    const pendentes = await sql<{ total: string }>`SELECT count(*) AS total FROM stored_versions
      WHERE owner_id = ${sessao.titular} AND ((status = 'pending' AND expires_at > statement_timestamp()) OR (status = 'checking' AND checking_until > statement_timestamp()))`.execute(
      banco,
    );
    if (Number(pendentes.rows[0]?.total ?? 0) >= LIMITES.arquivos.enviosAbertos) {
      throw new Recusa("limite_envios");
    }
    const objeto = objetoPedido ?? fontes.ids.novo();
    const versao = fontes.ids.novo();
    let sequencia = 1;
    if (objetoPedido) {
      const existente = await sql<{ purpose: string }>`SELECT purpose FROM stored_objects
        WHERE owner_id = ${sessao.titular} AND id = ${objeto} FOR UPDATE`.execute(banco);
      if (!existente.rows[0] || existente.rows[0].purpose !== finalidade)
        throw new Recusa("nao_encontrado");
      const ultima = await sql<{
        proxima: string;
      }>`SELECT coalesce(max(sequence), 0) + 1 AS proxima FROM stored_versions
        WHERE owner_id = ${sessao.titular} AND object_id = ${objeto}`.execute(banco);
      sequencia = Number(ultima.rows[0]?.proxima);
      if (!Number.isSafeInteger(sequencia) || sequencia < 1) throw new Recusa("indisponivel");
    } else {
      await sql`INSERT INTO stored_objects (owner_id, id, purpose, original_name, created_at)
        VALUES (${sessao.titular}, ${objeto}, ${finalidade}, ${nome}, statement_timestamp())`.execute(
        banco,
      );
    }
    const criada = await sql<{ storage_key: string; created_at: Date }>`
      INSERT INTO stored_keys (owner_id, object_id, version_id, kind)
      VALUES (${sessao.titular}, ${objeto}, ${versao}, 'arrival') RETURNING storage_key, created_at
    `.execute(banco);
    const chave = criada.rows[0];
    if (!chave) throw new Recusa("indisponivel");
    const versoes = await sql<{ expires_at: Date }>`INSERT INTO stored_versions
      (owner_id, id, object_id, sequence, operation_id, original_name, arrival_key, declared_size, declared_sha256, created_at, expires_at)
      VALUES (${sessao.titular}, ${versao}, ${objeto}, ${sequencia}, ${operacao}, ${nome}, ${chave.storage_key}, ${tamanho}, ${Buffer.from(sha256, "hex")},
              ${chave.created_at}, ${chave.created_at}::timestamptz + interval '15 minutes') RETURNING expires_at`.execute(
      banco,
    );
    const expira = versoes.rows[0]?.expires_at;
    if (!expira) throw new Recusa("indisponivel");
    await sql`INSERT INTO operation_receipts (owner_id, operation_id, digest, command, entity_type, entity_id,
      result, channel, client_id, receipt, recorded_at)
      VALUES (${sessao.titular}, ${operacao}, ${resumo}, 'pedirArquivo', 'arquivo', ${objeto},
        'applied', ${sessao.canal}, ${sessao.cliente}, ${JSON.stringify({ id: objeto, version_id: versao })}::jsonb, statement_timestamp())`.execute(
      banco,
    );
    return {
      id: objeto,
      version_id: versao,
      arrival_key: chave.storage_key,
      expires_at: expira,
      status: "pending",
    };
  });
  if (reserva.status !== "pending")
    return { data: { id: reserva.id, version_id: reserva.version_id } };
  const envio = await armazenamento.pedirEnvio({
    chave: reserva.arrival_key,
    tamanho,
    expiraEm: new Date(reserva.expires_at),
  });
  return {
    data: {
      id: reserva.id,
      version_id: reserva.version_id,
      upload_url: envio.url,
      upload_headers: envio.cabecalhos,
    },
  };
}
