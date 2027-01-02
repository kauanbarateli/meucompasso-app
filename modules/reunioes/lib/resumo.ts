import { revisaoDaTranscricao } from "@app/arquivos/servidor";
import { type Id, identificador } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import {
  agendar,
  type Canal,
  type ComandoComImpedimento,
  type Contexto,
  type Entidade,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";

export type PrevisaoDoResumo = { codigo: string; centavos?: number; partes?: number };
export type PreverResumo = (contexto: Contexto, id: Id) => Promise<PrevisaoDoResumo>;
const pedido = z.strictObject({
  revision: z.number().int().min(1),
  summary_version: z.number().int().positive().nullable(),
  estimated_cents: z.number().int().min(0).max(2_147_483_647),
  replace: z.boolean().optional(),
});
const vazio = z.strictObject({ status: z.literal("vazio") });

const origem = ({ banco, titular }: Contexto, id: Id) => revisaoDaTranscricao(banco, titular, id);

export async function consultarResumo(contexto: Contexto, id: Id, prever?: PreverResumo) {
  const transcricao = await origem(contexto, id);
  if (!transcricao) return null;
  const { rows } = await sql<{
    version: number;
    status: string;
    source_revision: number;
    content: unknown;
    derivative_revision: number | null;
  }>`
    SELECT s.version, s.status, s.source_revision, d.content, d.source_revision AS derivative_revision
    FROM meeting_summary_state s LEFT JOIN meeting_derivatives d
      ON d.owner_id = s.owner_id AND d.transcript_id = s.id AND d.kind = 'resumo'
    WHERE s.owner_id = ${contexto.titular} AND s.id = ${id}
  `.execute(contexto.banco);
  const estado = rows[0];
  const previsao: PrevisaoDoResumo = prever
    ? await prever(contexto, id)
    : { codigo: "indisponivel" };
  const desatualizado = estado && estado.source_revision !== transcricao.revision;
  return {
    revision: transcricao.revision,
    version: estado?.version ?? null,
    status: desatualizado ? "desatualizado" : (estado?.status ?? "vazio"),
    points:
      !desatualizado && estado?.derivative_revision === transcricao.revision && estado.content
        ? (estado.content as { pontos: unknown[] }).pontos
        : [],
    availability: previsao.codigo,
    estimated_cents: previsao.centavos ?? null,
    parts: previsao.partes ?? null,
  };
}

export function comandosDeResumo(prever?: PreverResumo) {
  const entidade: Entidade = {
    tipo: "resumoDaReuniao",
    async ler({ banco, titular }, id) {
      const { rows } = await sql<{
        version: number;
        status: string;
        source_revision: number;
        changed_at: Date;
        changed_channel: Canal;
      }>`
        SELECT version, status, source_revision, changed_at, changed_channel FROM meeting_summary_state
        WHERE owner_id = ${titular} AND id = ${id}
      `.execute(banco);
      const linha = rows[0];
      return linha
        ? {
            versao: linha.version,
            campos: { status: linha.status },
            alteradoEm: instante(linha.changed_at.toISOString()),
            canal: linha.changed_channel,
          }
        : null;
    },
    async inserir(contexto, id, alteracao) {
      await iniciar(contexto, id, alteracao);
    },
    async atualizar(contexto, id, alteracao) {
      await iniciar(contexto, id, alteracao);
    },
    async remover() {
      throw new Error("Operação indisponível.");
    },
  };
  async function iniciar(
    contexto: Contexto,
    id: Id,
    alteracao: { campos: Record<string, unknown>; versao: number; agora: string; canal: Canal },
  ) {
    const dados = pedido.parse(alteracao.campos);
    const { rows } = await sql<{ id: string }>`SELECT gen_random_uuid() AS id`.execute(
      contexto.banco,
    );
    const request = identificador(rows[0]?.id ?? "");
    await sql`
      INSERT INTO meeting_summary_state (owner_id,id,version,source_revision,status,request_id,estimated_cents,changed_at,changed_channel)
      VALUES (${contexto.titular},${id},${alteracao.versao},${dados.revision},'gerando',${request},${dados.estimated_cents},${alteracao.agora},${alteracao.canal})
      ON CONFLICT (owner_id,id) DO UPDATE SET version=EXCLUDED.version,source_revision=EXCLUDED.source_revision,
        status=EXCLUDED.status,request_id=EXCLUDED.request_id,estimated_cents=EXCLUDED.estimated_cents,
        changed_at=EXCLUDED.changed_at,changed_channel=EXCLUDED.changed_channel
    `.execute(contexto.banco);
    await agendar(contexto, {
      id: request,
      modulo: "assistente",
      tipo: "resumo_reuniao",
      entidade: request,
    });
  }
  const gerarResumoDaReuniao: ComandoComImpedimento = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "assistente.escrever",
    operacao: "criar",
    regravavel: true,
    entidade,
    campos: pedido,
    async impedimento(contexto, id, campos) {
      if (!contexto.temCapacidade?.("arquivos:ler"))
        return { code: "sem_permissao", message: "Este acesso não permite ler a transcrição." };
      const dados = pedido.parse(campos);
      const atual = await origem(contexto, id);
      if (!atual) return { code: "nao_encontrado", message: "Transcrição não encontrada." };
      if (atual.revision !== dados.revision)
        return { code: "versao_antiga", message: "A transcrição mudou. Confira novamente." };
      const registro = await entidade.ler(contexto, id);
      if ((registro?.versao ?? null) !== dados.summary_version)
        return { code: "versao_antiga", message: "O resumo mudou. Confira novamente." };
      if (
        registro &&
        (["gerando", "executando"].includes(String(registro.campos.status)) ||
          (registro.campos.status === "pronto" && !dados.replace))
      )
        return { code: "resumo_existente", message: "O resumo já está pronto ou em andamento." };
      const estimativa: PrevisaoDoResumo = prever
        ? await prever(contexto, id)
        : { codigo: "indisponivel" };
      if (estimativa.codigo === "teto_atingido")
        return {
          code: "teto_atingido",
          message: "O limite mensal da inteligência artificial foi atingido.",
        };
      if (estimativa.codigo !== "disponivel")
        return {
          code: "sem_permissao",
          message: "Autorize esta fonte nos Ajustes de inteligência artificial.",
        };
      if (estimativa.centavos !== dados.estimated_cents)
        return { code: "custo_alterado", message: "O custo previsto mudou. Confira novamente." };
      return null;
    },
  };
  const apagar: Entidade = {
    ...entidade,
    async atualizar(contexto, id, alteracao) {
      await sql`DELETE FROM meeting_derivatives WHERE owner_id = ${contexto.titular} AND transcript_id = ${id} AND kind = 'resumo'`.execute(
        contexto.banco,
      );
      await sql`UPDATE meeting_summary_state SET status='vazio', request_id=NULL, estimated_cents=NULL, version=${alteracao.versao}, changed_at=${alteracao.agora}, changed_channel=${alteracao.canal}
      WHERE owner_id=${contexto.titular} AND id=${id}`.execute(contexto.banco);
    },
  };
  const apagarResumoDaReuniao: ComandoComImpedimento = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "arquivos:escrever",
    operacao: "editar",
    entidade: apagar,
    campos: vazio,
    semJuncao: true,
    async impedimento(contexto, id) {
      const atual = await entidade.ler(contexto, id);
      return atual?.campos.status === "executando"
        ? { code: "resumo_em_andamento", message: "Aguarde a geração terminar." }
        : null;
    },
  };
  return { gerarResumoDaReuniao, apagarResumoDaReuniao };
}
