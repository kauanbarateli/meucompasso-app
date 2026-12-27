import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { AvisoClickUp } from "@app/conectores/clickup/avisos";
import { desativadoPelaPessoa } from "@app/servidor/interruptores";
import type { Ler } from "@app/servidor/modulo";
import { agendar, type Contexto, travarContadorDeMudancas } from "@app/servidor/modulo";
import type { Segredos } from "@app/servidor/segredos";
import {
  type AutorizarPersistencia,
  CONSULTAR_TAREFAS,
  iniciarCargaPersistida,
} from "./persistencia.ts";
import { agendarCarga, type PortasDaCarga } from "./trabalho.ts";

type AutorizacaoDaCarga = AutorizarPersistencia & {
  geracaoDoConteudo(
    contexto: Contexto,
    alvo: { conexao: Id; permissao: string },
  ): Promise<number | null>;
};

export const CONFERIR_AVISO = "conferirAvisoClickUp";

/** Com a trava do titular, não há aviso gravado entre desligar o módulo e cancelar sua fila. */
export async function registrarAvisoClickUp(
  contexto: Contexto,
  ids: GeradorDeIds,
  portas: AutorizacaoDaCarga,
  canal: Id,
  aviso: AvisoClickUp,
): Promise<"gravado" | "ignorado"> {
  await travarContadorDeMudancas(contexto);
  if (await desativadoPelaPessoa(contexto, "clickup")) return "ignorado";
  const { banco, titular, agora } = contexto;
  const alvo = await banco
    .selectFrom("clickup_notice_channels")
    .select(["id", "connection_id", "generation", "health"])
    .where("owner_id", "=", titular)
    .where("id", "=", canal)
    .forUpdate()
    .executeTakeFirst();
  if (alvo?.health !== "active") return "ignorado";
  const conexao = alvo.connection_id as Id;
  if (
    !(await portas.servicoValido(contexto, conexao)) ||
    (await portas.geracaoDoConteudo(contexto, { conexao, permissao: CONSULTAR_TAREFAS })) !==
      alvo.generation
  )
    return "ignorado";
  const anterior = await banco
    .selectFrom("clickup_notice_watermarks")
    .select("sequence")
    .where("owner_id", "=", titular)
    .where("channel_id", "=", canal)
    .where("task_id", "=", aviso.tarefa)
    .executeTakeFirst();
  if (anterior && BigInt(anterior.sequence) >= BigInt(aviso.sequencia)) return "ignorado";
  const inserido = await banco
    .insertInto("clickup_notice_events")
    .values({
      owner_id: titular,
      channel_id: canal,
      event_id: aviso.evento,
      task_id: aviso.tarefa,
      sequence: aviso.sequencia,
      received_at: agora,
    })
    .onConflict((c) => c.columns(["owner_id", "channel_id", "event_id"]).doNothing())
    .returning("event_id")
    .executeTakeFirst();
  if (!inserido) return "ignorado";
  await banco
    .insertInto("clickup_notice_watermarks")
    .values({
      owner_id: titular,
      channel_id: canal,
      task_id: aviso.tarefa,
      sequence: aviso.sequencia,
    })
    .onConflict((c) =>
      c.columns(["owner_id", "channel_id", "task_id"]).doUpdateSet({ sequence: aviso.sequencia }),
    )
    .execute();
  await banco
    .insertInto("clickup_notice_pending")
    .values({
      owner_id: titular,
      channel_id: canal,
      task_id: aviso.tarefa,
      sequence: aviso.sequencia,
    })
    .onConflict((c) =>
      c.columns(["owner_id", "channel_id", "task_id"]).doUpdateSet({ sequence: aviso.sequencia }),
    )
    .execute();
  const trabalho = await banco
    .selectFrom("jobs")
    .select("id")
    .where("owner_id", "=", titular)
    .where("kind", "=", "clickup")
    .where("entity_type", "=", CONFERIR_AVISO)
    .where("entity_id", "=", canal)
    .where("status", "in", ["pending", "running"])
    .executeTakeFirst();
  if (!trabalho)
    await agendar(contexto, {
      id: ids.novo(),
      modulo: "clickup",
      tipo: CONFERIR_AVISO,
      entidade: canal,
      conta: conexao,
    });
  return "gravado";
}

export const CONFERIR_PERIODICA = "conferirPeriodicaClickUp";
const INTERVALO_SIMULADO_MS = 15 * 60_000;

/** A pista não é conteúdo: cada execução inicia a mesma carga completa autorizada do MC12-01. */
export interface ServicoDosCanais {
  assegurar(id: string, sinal: AbortSignal): Promise<{ segredo: Uint8Array; recriado: boolean }>;
}
export interface FontesDosCanais {
  segredos: Segredos;
  servico: ServicoDosCanais;
}
type CanalPreparado = { geracao: number; segredo: Uint8Array } | null;
export function trabalhoDosAvisos(
  ids: GeradorDeIds,
  portas: PortasDaCarga & AutorizacaoDaCarga,
  canais?: FontesDosCanais,
) {
  return {
    async preparar(alvo: { tipo: string; id: Id }, ler: Ler): Promise<CanalPreparado> {
      if (alvo.tipo !== CONFERIR_PERIODICA || !canais) return null;
      const canal = await ler(({ banco, titular }) =>
        banco
          .selectFrom("clickup_notice_channels")
          .select("connection_id")
          .where("owner_id", "=", titular)
          .where("id", "=", alvo.id)
          .executeTakeFirst(),
      );
      if (!canal) return null;
      const resultado: { valor: CanalPreparado } = { valor: null };
      await portas.comAcessoDoConector(
        ler,
        { conexao: canal.connection_id as Id, permissao: CONSULTAR_TAREFAS },
        async (_acesso, geracao) => {
          const resposta = await canais.servico.assegurar(alvo.id, AbortSignal.timeout(10_000));
          if (resposta.segredo.byteLength < 32) throw new Error("Canal indisponível.");
          resultado.valor = { geracao, segredo: resposta.segredo };
        },
      );
      return resultado.valor;
    },
    async gravar(
      contexto: Contexto,
      alvo: { tipo: string; id: Id },
      preparado: CanalPreparado = null,
    ) {
      if (alvo.tipo !== CONFERIR_AVISO && alvo.tipo !== CONFERIR_PERIODICA) return;
      await travarContadorDeMudancas(contexto);
      if (await desativadoPelaPessoa(contexto, "clickup")) return;
      const { banco, titular, agora } = contexto;
      const canal = await banco
        .selectFrom("clickup_notice_channels")
        .select(["connection_id", "workspace_id", "generation"])
        .where("owner_id", "=", titular)
        .where("id", "=", alvo.id)
        .forUpdate()
        .executeTakeFirst();
      if (!canal) return;
      const conexao = canal.connection_id as Id;
      const geracaoAtual = await portas.geracaoDoConteudo(contexto, {
        conexao,
        permissao: CONSULTAR_TAREFAS,
      });
      if (!(await portas.servicoValido(contexto, conexao)) || geracaoAtual === null) return;
      if (alvo.tipo === CONFERIR_PERIODICA) {
        if (!canais || !preparado || preparado.geracao !== geracaoAtual) return;
        const publicada = await portas.publicarConteudo(
          contexto,
          { conexao, permissao: CONSULTAR_TAREFAS, geracao: geracaoAtual },
          async ({ banco, titular, agora }) => {
            const anterior = await canais.segredos.ler(banco, titular, alvo.id);
            const chaveAnterior =
              anterior &&
              typeof anterior === "object" &&
              "chave" in anterior &&
              typeof anterior.chave === "string"
                ? anterior.chave
                : null;
            const chaveNova = Buffer.from(preparado.segredo).toString("base64");
            if (chaveAnterior && chaveAnterior !== chaveNova) {
              await banco
                .deleteFrom("clickup_notice_events")
                .where("owner_id", "=", titular)
                .where("channel_id", "=", alvo.id)
                .execute();
              await banco
                .deleteFrom("clickup_notice_watermarks")
                .where("owner_id", "=", titular)
                .where("channel_id", "=", alvo.id)
                .execute();
            }
            await canais.segredos.guardar(banco, titular, alvo.id, {
              tipo: "aviso_clickup",
              chave: chaveNova,
            });
            await banco
              .updateTable("clickup_notice_channels")
              .set({ generation: geracaoAtual, health: "active", checked_at: agora })
              .where("owner_id", "=", titular)
              .where("id", "=", alvo.id)
              .execute();
          },
        );
        if (!publicada) return;
      } else if (geracaoAtual !== canal.generation) return;
      const pendente = await banco
        .selectFrom("clickup_notice_pending")
        .select("task_id")
        .where("owner_id", "=", titular)
        .where("channel_id", "=", alvo.id)
        .executeTakeFirst();
      if (!pendente && alvo.tipo === CONFERIR_AVISO) return;
      const carga = await banco
        .selectFrom("clickup_loads")
        .select("id")
        .where("owner_id", "=", titular)
        .where("connection_id", "=", conexao)
        .where("workspace_id", "=", canal.workspace_id)
        .executeTakeFirst();
      if (carga) {
        await agendar(contexto, {
          id: ids.novo(),
          modulo: "clickup",
          tipo: alvo.tipo,
          entidade: alvo.id,
          conta: conexao,
          para: instante(new Date(Date.parse(agora) + 5_000).toISOString()),
        });
        return;
      }
      const listas = await banco
        .selectFrom("clickup_catalog")
        .select("external_id")
        .where("owner_id", "=", titular)
        .where("connection_id", "=", conexao)
        .where("workspace_id", "=", canal.workspace_id)
        .where("kind", "=", "list")
        .where("selected", "=", true)
        .execute();
      if (listas.length) {
        const cargaId = ids.novo();
        const iniciada = await iniciarCargaPersistida(
          contexto,
          portas,
          { conexao, workspace: canal.workspace_id, geracao: geracaoAtual },
          {
            id: cargaId,
            responsavel: "",
            listas: listas.map((item) => item.external_id),
            fechadasDesde: instante(new Date(Date.parse(agora) - 30 * 86_400_000).toISOString()),
          },
        );
        if (!iniciada) return;
        await agendarCarga(contexto, ids, cargaId, conexao);
      }
      await banco
        .deleteFrom("clickup_notice_pending")
        .where("owner_id", "=", titular)
        .where("channel_id", "=", alvo.id)
        .execute();
      if (alvo.tipo === CONFERIR_PERIODICA)
        await agendar(contexto, {
          id: ids.novo(),
          modulo: "clickup",
          tipo: CONFERIR_PERIODICA,
          entidade: alvo.id,
          conta: conexao,
          para: instante(new Date(Date.parse(agora) + INTERVALO_SIMULADO_MS).toISOString()),
        });
    },
  };
}

/** A escolha da pessoa inicia também a conferência do canal, sem chamar provedor na transação. */
export async function garantirCanalDeAvisos(
  contexto: Contexto,
  ids: GeradorDeIds,
  alvo: { conexao: Id; workspace: string; geracao: number },
) {
  const { banco, titular } = contexto;
  let canal = await banco
    .selectFrom("clickup_notice_channels")
    .select("id")
    .where("owner_id", "=", titular)
    .where("connection_id", "=", alvo.conexao)
    .where("workspace_id", "=", alvo.workspace)
    .forUpdate()
    .executeTakeFirst();
  if (!canal) {
    const id = ids.novo();
    await banco
      .insertInto("clickup_notice_channels")
      .values({
        owner_id: titular,
        id,
        connection_id: alvo.conexao,
        workspace_id: alvo.workspace,
        generation: alvo.geracao,
        health: "suspended",
        checked_at: null,
      })
      .execute();
    canal = { id };
  }
  const vivo = await banco
    .selectFrom("jobs")
    .select("id")
    .where("owner_id", "=", titular)
    .where("kind", "=", "clickup")
    .where("entity_type", "=", CONFERIR_PERIODICA)
    .where("entity_id", "=", canal.id)
    .where("status", "in", ["pending", "running"])
    .executeTakeFirst();
  if (!vivo)
    await agendar(contexto, {
      id: ids.novo(),
      modulo: "clickup",
      tipo: CONFERIR_PERIODICA,
      entidade: canal.id as Id,
      conta: alvo.conexao,
    });
}
