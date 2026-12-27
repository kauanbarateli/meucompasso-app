import type { Id } from "@app/base/identificadores";
import { LIMITES_DA_COPIA } from "@app/base/politica-da-copia";
import { type Instante, instante } from "@app/base/tempo";
import { sql } from "kysely";
import type { Banco } from "../banco.ts";
import { estadoDaCopiaNaTransacao } from "../copia.ts";
import type { Transacao } from "../modulo.ts";
import { type CatalogoDeDiagnostico, type Diagnostico, filtrarDiagnostico } from "./diagnostico.ts";
import { cortes } from "./limpeza.ts";
import {
  type AlertaDeOperacao,
  type EntradaDaEntrega,
  type EnviarAlerta,
  enviarComRepeticao,
  GUARDA_DIAS,
  GUARDA_MS,
  IDADE_DA_FILA_MS,
  JANELA_DE_ERROS_MS,
} from "./regras-diagnostico.ts";

const usoNormal = (registro: Diagnostico) =>
  !registro.falha &&
  ["ok", "applied", "rascunho_criado", "rascunho_retomado", "rascunho_descartado"].includes(
    registro.codigo,
  );

/** Os que abrem episódio aqui. Os demais alertas são encaminhados por fora. */
type Codigo = Extract<AlertaDeOperacao["codigo"], "erros_do_servidor" | "fila_atrasada">;
const antesDe = (agora: Instante, ms: number) =>
  instante(new Date(Date.parse(agora) - ms).toISOString());

function erroDoServidor(registro: Diagnostico) {
  return (
    registro.evento !== "limpeza" &&
    registro.evento !== "interface" &&
    registro.codigo === "indisponivel"
  );
}

async function contarErros(banco: Transacao, agora: Instante) {
  const dados = await sql<{ contagem: number }>`
    SELECT count(*)::int AS contagem
    FROM operation_diagnostics.events
    WHERE server_error AND observed_at > ${antesDe(agora, JANELA_DE_ERROS_MS)}
      AND observed_at <= ${agora}
  `.execute(banco);
  return dados.rows[0]?.contagem ?? 0;
}

async function travarEpisodio(banco: Transacao, codigo: Codigo) {
  const dados = await sql<{ ativo: boolean }>`
    SELECT active AS ativo FROM operation_diagnostics.episodes WHERE code = ${codigo} FOR UPDATE
  `.execute(banco);
  return dados.rows[0]?.ativo ?? false;
}

async function mudarEpisodio(
  banco: Transacao,
  codigo: Codigo,
  contagem: number,
  horario: Instante,
  { antes, agora }: { antes: boolean; agora: boolean },
): Promise<AlertaDeOperacao | null> {
  await sql`
    UPDATE operation_diagnostics.episodes SET active = ${agora} WHERE code = ${codigo}
  `.execute(banco);
  if (antes || !agora) return null;
  await sql`
    INSERT INTO operation_diagnostics.alerts (code, count, observed_at)
    VALUES (${codigo}, ${contagem}, ${horario})
  `.execute(banco);
  return { codigo, contagem, horario };
}

async function contarFila(banco: Transacao, agora: Instante) {
  const corte = antesDe(agora, IDADE_DA_FILA_MS);
  const dados = await sql<{ pendentes: number; emCurso: number; vencidos: number; falhas: number }>`
    SELECT
      (count(*) FILTER (WHERE status = 'pending'))::int AS pendentes,
      (count(*) FILTER (WHERE status = 'running'))::int AS "emCurso",
      (count(*) FILTER (
        WHERE status = 'pending' AND coalesce(run_at, created_at) <= ${corte}
           OR status = 'running' AND lease_until <= ${corte}
      ))::int AS vencidos,
      (count(*) FILTER (WHERE status = 'failed'))::int AS falhas
    FROM jobs
    WHERE status IN ('pending', 'running', 'failed')
  `.execute(banco);
  return dados.rows[0] ?? { pendentes: 0, emCurso: 0, vencidos: 0, falhas: 0 };
}

export function criarGuardaDiagnostica({
  banco,
  catalogo,
  enviarAlerta,
}: {
  banco: Banco;
  catalogo: CatalogoDeDiagnostico;
  enviarAlerta?: EnviarAlerta;
}) {
  let camposRecusados = 0;
  let falhasDeAlerta = 0;

  function avisar(alerta: AlertaDeOperacao | null) {
    if (!alerta || !enviarAlerta) return;
    void enviarComRepeticao(enviarAlerta, alerta, () => {
      falhasDeAlerta++;
    });
  }

  return {
    async gravar(entradas: readonly EntradaDaEntrega[], agora: Instante) {
      const corte = antesDe(agora, GUARDA_MS);
      const referencias = new Map<Id, string | null>();
      const registros: { registro: Diagnostico; observadoEm: Instante; referencia?: string }[] = [];
      for (const { registro: original, observadoEm, titular } of entradas) {
        const registro = filtrarDiagnostico(original, catalogo);
        if (!registro || registro.account_ref !== undefined) {
          camposRecusados++;
          continue;
        }
        if (observadoEm <= corte || observadoEm > agora) continue;

        const normal = usoNormal(registro);
        const rascunho = registro.codigo.startsWith("rascunho_");
        const contaUso =
          normal &&
          (registro.codigo === "ok" || registro.codigo === "applied") &&
          (registro.evento === "consulta" || registro.evento === "comando");
        const precisaReferencia = !rascunho && (!normal || contaUso);
        if (titular && precisaReferencia && !referencias.has(titular)) {
          const referencia = await banco
            .lerComoPessoa(titular, async (transacao) => {
              const dados = await sql<{ referencia: string | null }>`
              SELECT diagnostic_ref AS referencia FROM accounts WHERE owner_id = ${titular}
            `.execute(transacao);
              return dados.rows[0]?.referencia ?? null;
            })
            .catch(() => null);
          referencias.set(titular, referencia);
        }
        const referencia = precisaReferencia && titular && referencias.get(titular);
        if (!normal && referencia) registro.account_ref = referencia;
        registros.push({
          registro,
          observadoEm,
          ...(contaUso && referencia ? { referencia } : {}),
        });
      }
      if (!registros.length) return;
      const houveErro = registros.some(({ registro }) => erroDoServidor(registro));
      const alerta = await banco.comoExecutor(async (transacao) => {
        const codigo = "erros_do_servidor";
        const ativo = houveErro && (await travarEpisodio(transacao, codigo));
        const antes = ativo && (await contarErros(transacao, agora)) > 0;
        const uso = registros.filter(({ registro }) => usoNormal(registro));
        for (const { registro, observadoEm, referencia } of uso) {
          await sql`INSERT INTO operation_diagnostics.usage_totals
            (day, event, name, module, channel, code, count, duration_ms)
            VALUES (${observadoEm.slice(0, 10)}::date, ${registro.evento}, ${registro.nome ?? ""},
              ${registro.modulo ?? ""}, ${registro.canal ?? ""}, ${registro.codigo}, 1, ${registro.duracao_ms})
            ON CONFLICT (day, event, name, module, channel, code) DO UPDATE SET
              count = operation_diagnostics.usage_totals.count + 1,
              duration_ms = operation_diagnostics.usage_totals.duration_ms + EXCLUDED.duration_ms
          `.execute(transacao);
          if (
            referencia &&
            (registro.codigo === "ok" || registro.codigo === "applied") &&
            (registro.evento === "consulta" || registro.evento === "comando")
          ) {
            await sql`INSERT INTO operation_diagnostics.account_usage (day, account_ref, event, count)
              VALUES (${observadoEm.slice(0, 10)}::date, ${referencia}::uuid, ${registro.evento}, 1)
              ON CONFLICT (day, account_ref, event) DO UPDATE SET
                count = operation_diagnostics.account_usage.count + 1
            `.execute(transacao);
          }
        }
        const falhas = registros.filter(({ registro }) => !usoNormal(registro));
        const linhas = falhas.map(
          ({ registro, observadoEm }) => sql`
          (${registro.request_id}::uuid, ${registro.evento}, ${registro.codigo},
            ${observadoEm}::timestamptz, ${erroDoServidor(registro)}, ${JSON.stringify(registro)}::jsonb)
        `,
        );
        if (linhas.length)
          await sql`
          INSERT INTO operation_diagnostics.events
            (request_id, event, code, observed_at, server_error, record)
          VALUES ${sql.join(linhas)}
          ON CONFLICT (request_id, event) DO NOTHING
        `.execute(transacao);
        if (!houveErro) return null;
        const contagem = await contarErros(transacao, agora);
        return mudarEpisodio(transacao, codigo, contagem, agora, { antes, agora: contagem >= 5 });
      });
      avisar(alerta);
    },

    async conferirFila(agora: Instante) {
      const alerta = await banco.comoExecutor(async (transacao) => {
        const codigo = "fila_atrasada";
        const antes = await travarEpisodio(transacao, codigo);
        const { vencidos } = await contarFila(transacao, agora);
        return mudarEpisodio(transacao, codigo, vencidos, agora, { antes, agora: vencidos > 0 });
      });
      avisar(alerta);
    },

    async conferirCopia(agora: Instante) {
      const alertas = await banco.comoExecutor(async (transacao) => {
        const estado = await estadoDaCopiaNaTransacao(transacao, agora);
        const saida: AlertaDeOperacao[] = [];
        for (const [codigo, limite] of [
          ["copia_atrasada", LIMITES_DA_COPIA.alertaMs],
          ["copia_incidente", LIMITES_DA_COPIA.incidenteMs],
        ] as const) {
          const anterior = (
            await sql<{ active: boolean }>`
            SELECT active FROM recovery.copy_episodes WHERE code = ${codigo} FOR UPDATE
          `.execute(transacao)
          ).rows[0];
          if (!anterior) throw new Error("Episódio da cópia ausente.");
          const ativo = estado.configurada && estado.idadeMs !== null && estado.idadeMs >= limite;
          if (ativo === anterior.active) continue;
          await sql`UPDATE recovery.copy_episodes SET active = ${ativo} WHERE code = ${codigo}`.execute(
            transacao,
          );
          if (ativo) {
            const contagem = Math.min(estado.contagem, 2_147_483_647);
            await sql`INSERT INTO recovery.copy_alerts (code, count, observed_at)
              VALUES (${codigo}, ${contagem}, ${agora})`.execute(transacao);
            saida.push({ codigo, contagem, horario: agora });
          }
        }
        return saida;
      });
      for (const alerta of alertas) avisar(alerta);
    },

    async limpar(agora: Instante) {
      await banco.comoExecutor(async (transacao) => {
        const corte = (await cortes(transacao, agora))(GUARDA_DIAS);
        await sql`DELETE FROM operation_diagnostics.events WHERE ctid IN (
          SELECT ctid FROM operation_diagnostics.events WHERE observed_at <= ${corte}
          ORDER BY observed_at LIMIT 5000
        )`.execute(transacao);
        await sql`DELETE FROM operation_diagnostics.usage_totals WHERE ctid IN (
          SELECT ctid FROM operation_diagnostics.usage_totals WHERE day < ${corte}::date
          ORDER BY day LIMIT 5000
        )`.execute(transacao);
        await sql`DELETE FROM recovery.copy_alerts WHERE ctid IN (
          SELECT ctid FROM recovery.copy_alerts WHERE observed_at <= ${corte}
          ORDER BY observed_at LIMIT 5000
        )`.execute(transacao);
        await sql`DELETE FROM operation_diagnostics.account_usage WHERE ctid IN (
          SELECT ctid FROM operation_diagnostics.account_usage WHERE day < ${corte}::date
          ORDER BY day LIMIT 5000
        )`.execute(transacao);
        await sql`DELETE FROM operation_diagnostics.alerts WHERE ctid IN (
          SELECT ctid FROM operation_diagnostics.alerts WHERE observed_at <= ${corte}
          ORDER BY observed_at LIMIT 5000
        )`.execute(transacao);
      });
    },

    localizar(requestId: string, agora: Instante) {
      return banco.comoExecutor(
        async (transacao) =>
          (
            await sql<{ registro: Diagnostico; horario: Date }>`
          SELECT record AS registro, observed_at AS horario
          FROM operation_diagnostics.events
          WHERE request_id = ${requestId}::uuid AND observed_at > ${antesDe(agora, GUARDA_MS)}
          ORDER BY observed_at
        `.execute(transacao)
          ).rows,
      );
    },

    resumo(agora: Instante) {
      const corte = antesDe(agora, GUARDA_MS);
      return banco.comoExecutor(async (transacao) => {
        const pedidos = (
          await sql<{ contagem: number; media_ms: number | null }>`
          SELECT coalesce(sum(count), 0)::int AS contagem,
            round(sum(duration_ms)::numeric / nullif(sum(count), 0))::float8 AS media_ms
          FROM operation_diagnostics.usage_totals
          WHERE event IN ('comando', 'consulta') AND day >= ${corte}::date
        `.execute(transacao)
        ).rows[0];
        const erros = (
          await sql<{ modulo: string | null; codigo: string; contagem: number; contas: number }>`
          SELECT record->>'modulo' AS modulo, code AS codigo, count(*)::int AS contagem,
            count(DISTINCT record->>'account_ref')::int AS contas
          FROM operation_diagnostics.events
          WHERE (server_error OR event = 'interface') AND observed_at > ${corte}
          GROUP BY 1, 2 ORDER BY contagem DESC, 1, 2
        `.execute(transacao)
        ).rows;
        const alertas = (
          await sql<{ codigo: Codigo; contagem: number; horario: Date }>`
          SELECT code AS codigo, count AS contagem, observed_at AS horario
          FROM operation_diagnostics.alerts
          WHERE observed_at > ${corte}
          ORDER BY observed_at DESC LIMIT 20
        `.execute(transacao)
        ).rows;
        const daCopia = (
          await sql<{ codigo: Codigo; contagem: number; horario: Date }>`
          SELECT code AS codigo, count AS contagem, observed_at AS horario
          FROM recovery.copy_alerts WHERE observed_at > ${corte} ORDER BY observed_at DESC LIMIT 20
        `.execute(transacao)
        ).rows;
        const todosAlertas = [...alertas, ...daCopia]
          .sort((a, b) => b.horario.getTime() - a.horario.getTime())
          .slice(0, 20);
        return {
          pedidos,
          erros,
          alertas: todosAlertas,
          fila: await contarFila(transacao, agora),
          copia: await estadoDaCopiaNaTransacao(transacao, agora),
        };
      });
    },

    contadores: () => ({ camposRecusados, falhasDeAlerta }),
  };
}
