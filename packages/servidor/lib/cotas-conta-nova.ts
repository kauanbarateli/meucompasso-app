import { sql } from "kysely";
import type { Contexto } from "../modulo.ts";
import { Recusa } from "./recusa.ts";

export interface CotasDeContaNova {
  dias: number;
  gravacoesPorDia: number;
  arquivosBytes: number;
  outrasGravacoes?: (contexto: Contexto) => Promise<number>;
  outrosBytes?: (banco: Contexto["banco"], titular: Contexto["titular"]) => Promise<number>;
}

/** O contador de mudanças já está travado; reenvios com recibo são atendidos antes desta prova. */
export async function exigirCotaDeGravacao(contexto: Contexto, cotas: CotasDeContaNova | null) {
  if (!cotas) return;
  if (
    !Number.isSafeInteger(cotas.dias) ||
    cotas.dias < 1 ||
    !Number.isSafeInteger(cotas.gravacoesPorDia) ||
    cotas.gravacoesPorDia < 1
  )
    throw new Recusa("indisponivel");
  const { rows } = await sql<{ nova: boolean; total: string; minutos_restantes: number }>`
    SELECT a.created_at > clock_timestamp() - make_interval(days => ${cotas.dias}) AS nova,
      ceil(extract(epoch FROM ((date_trunc('day', clock_timestamp() AT TIME ZONE 'UTC')
        + interval '1 day') AT TIME ZONE 'UTC' - clock_timestamp())) / 60)::int AS minutos_restantes,
      (SELECT count(*) FROM operation_receipts r WHERE r.owner_id = ${contexto.titular}
        AND r.result = 'applied' AND r.recorded_at >=
          (date_trunc('day', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')) AS total
    FROM accounts a WHERE a.owner_id = ${contexto.titular}
  `.execute(contexto.banco);
  const linha = rows[0];
  if (!linha) throw new Recusa("sem_sessao");
  const outras = linha.nova ? ((await cotas.outrasGravacoes?.(contexto)) ?? 0) : 0;
  if (!Number.isSafeInteger(outras) || outras < 0) throw new Recusa("indisponivel");
  if (linha.nova && Number(linha.total) + outras >= cotas.gravacoesPorDia) {
    const minutos = Math.max(1, linha.minutos_restantes);
    throw new Recusa(
      "limite_gravacoes_conta_nova",
      `O limite diário de gravações desta conta foi atingido. Tente novamente em até ${minutos} ${minutos === 1 ? "minuto" : "minutos"}.`,
    );
  }
}

/** Chamada com o contador da conta travado, incluindo reservas que ainda ocupam armazenamento. */
export async function exigirCotaDeArquivo(
  banco: Contexto["banco"],
  titular: Contexto["titular"],
  cotas: CotasDeContaNova | null,
  tamanho: number,
  versao: string | null = null,
  bytesSubstituidos = 0,
) {
  if (!cotas) return;
  if (
    !Number.isSafeInteger(cotas.dias) ||
    cotas.dias < 1 ||
    !Number.isSafeInteger(cotas.arquivosBytes) ||
    cotas.arquivosBytes < 1 ||
    !Number.isSafeInteger(tamanho) ||
    tamanho < 1
  )
    throw new Recusa("indisponivel");
  const { rows } = await sql<{ nova: boolean; total: string; atual: string }>`
    SELECT a.created_at > clock_timestamp() - make_interval(days => ${cotas.dias}) AS nova,
      coalesce(sum(CASE WHEN v.status = 'ready' THEN coalesce(v.stored_size, v.declared_size)
        ELSE greatest(v.declared_size, coalesce(v.quota_reserved_size, 0)) END), 0)::text AS total,
      coalesce(sum(CASE WHEN v.id = ${versao}::uuid THEN
        CASE WHEN v.status = 'ready' THEN coalesce(v.stored_size, v.declared_size)
          ELSE greatest(v.declared_size, coalesce(v.quota_reserved_size, 0)) END ELSE 0 END), 0)::text AS atual
    FROM accounts a LEFT JOIN stored_versions v ON v.owner_id = a.owner_id AND EXISTS (
      SELECT 1 FROM stored_keys k WHERE k.owner_id = v.owner_id AND k.version_id = v.id AND k.removed_at IS NULL
    ) WHERE a.owner_id = ${titular} GROUP BY a.owner_id, a.created_at
  `.execute(banco);
  const linha = rows[0];
  if (!linha) throw new Recusa("sem_sessao");
  const total = Number(linha.total);
  const atual = Number(linha.atual);
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(atual))
    throw new Recusa("indisponivel");
  const outros = linha.nova ? ((await cotas.outrosBytes?.(banco, titular)) ?? 0) : 0;
  if (
    !Number.isSafeInteger(outros) ||
    outros < 0 ||
    !Number.isSafeInteger(bytesSubstituidos) ||
    bytesSubstituidos < 0 ||
    (linha.nova && bytesSubstituidos > outros)
  )
    throw new Recusa("indisponivel");
  if (
    linha.nova &&
    total + outros - bytesSubstituidos - atual + Math.max(atual, tamanho) > cotas.arquivosBytes
  )
    throw new Recusa("limite_arquivos_conta_nova");
}
