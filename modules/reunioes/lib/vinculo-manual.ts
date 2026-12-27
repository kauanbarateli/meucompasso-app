import { cabecalhoDaTranscricao } from "@app/arquivos/servidor";
import { instante } from "@app/base/tempo";
import { travarCalendarioParaTranscricao } from "@app/conexoes/servidor";
import type { ComandoComImpedimento, Consulta, Contexto, Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import { cabecalhoDaLeitura, idDaPublicacao } from "../contrato.ts";
import type { FonteDeOcorrenciasDeTranscricao } from "./fontes-de-calendario.ts";

const camposDoVinculo = z.strictObject({
  calendar_id: z.uuid(),
  occurrence_key: z.string().min(1).max(4096),
  occurrence_version: z.string().min(1).max(256),
  starts_at: z.iso.datetime(),
  ends_at: z.iso.datetime(),
});

export function comandosDeVinculo(fonte?: FonteDeOcorrenciasDeTranscricao) {
  const entidade: Entidade = {
    tipo: "vinculoDeTranscricao",
    async ler({ banco, titular }, id) {
      const { rows } = await sql<{
        calendar_id: string;
        occurrence_key: string;
        occurrence_version: string;
        starts_at: Date;
        ends_at: Date;
        version: number;
        changed_at: Date;
        changed_channel: "web" | "mac";
      }>`
        SELECT calendar_id, occurrence_key, occurrence_version, starts_at, ends_at, version, changed_at, changed_channel
        FROM meeting_event_links WHERE owner_id = ${titular} AND document_id = ${id} FOR UPDATE`.execute(
        banco,
      );
      const valor = rows[0];
      return valor
        ? {
            versao: valor.version,
            alteradoEm: instante(valor.changed_at.toISOString()),
            canal: valor.changed_channel,
            campos: {
              calendar_id: valor.calendar_id,
              occurrence_key: valor.occurrence_key,
              occurrence_version: valor.occurrence_version,
              starts_at: valor.starts_at.toISOString(),
              ends_at: valor.ends_at.toISOString(),
            },
          }
        : null;
    },
    async inserir({ banco, titular }, id, { campos, agora, canal }) {
      await sql`INSERT INTO meeting_event_links (owner_id,document_id,calendar_id,occurrence_key,occurrence_version,starts_at,ends_at,version,changed_at,changed_channel)
        VALUES (${titular},${id},${campos.calendar_id},${campos.occurrence_key},${campos.occurrence_version},${campos.starts_at},${campos.ends_at},1,${agora},${canal})`.execute(
        banco,
      );
    },
    async atualizar({ banco, titular }, id, { campos, versao, agora, canal }) {
      await sql`UPDATE meeting_event_links SET calendar_id=${campos.calendar_id},occurrence_key=${campos.occurrence_key},
        occurrence_version=${campos.occurrence_version},starts_at=${campos.starts_at},ends_at=${campos.ends_at},
        version=${versao},changed_at=${agora},changed_channel=${canal}
        WHERE owner_id=${titular} AND document_id=${id}`.execute(banco);
    },
    async remover() {
      throw new Error("O vínculo é substituído por escolha da pessoa.");
    },
  };
  const validar = async (contexto: Contexto, id: string, valores: Record<string, unknown>) => {
    if (contexto.temCapacidade?.("agenda.detalhes") !== true)
      return { code: "sem_permissao", message: "Este acesso não permite consultar eventos." };
    if (!fonte || !(await cabecalhoDaTranscricao(contexto.banco, contexto.titular, id)))
      return { code: "nao_encontrado", message: "Transcrição ou evento não encontrado." };
    const dados = camposDoVinculo.parse(valores);
    if (!(await travarCalendarioParaTranscricao(contexto, dados.calendar_id)))
      return { code: "nao_encontrado", message: "Transcrição ou evento não encontrado." };
    const de = new Date(Date.parse(dados.starts_at) - 1).toISOString();
    const ate = new Date(Date.parse(dados.ends_at) + 1).toISOString();
    const lista = await fonte.ocorrencias(contexto, {
      desde: de,
      ate,
      calendarios: [dados.calendar_id],
    });
    const exata = lista.some(
      (evento) =>
        evento.calendario === dados.calendar_id &&
        evento.ocorrencia === dados.occurrence_key &&
        evento.versao === dados.occurrence_version &&
        evento.inicio === dados.starts_at &&
        evento.fim === dados.ends_at,
    );
    return exata
      ? null
      : { code: "nao_encontrado", message: "Transcrição ou evento não encontrado." };
  };
  const comum = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "arquivos:escrever",
    entidade,
    campos: camposDoVinculo,
    sigilosos: ["occurrence_key", "occurrence_version"],
    impedimento: validar,
  } as const;
  const criar: ComandoComImpedimento = { ...comum, operacao: "criar" };
  const alterar: ComandoComImpedimento = { ...comum, operacao: "editar", semJuncao: true };
  return { vincularTranscricaoAoEvento: criar, alterarVinculoDaTranscricao: alterar };
}

export function consultaDeCandidatos(
  fonte?: FonteDeOcorrenciasDeTranscricao,
): Consulta<{ id: string }, unknown> {
  return {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "agenda.detalhes",
    entrada: z.strictObject({ id: idDaPublicacao }),
    async carregar(contexto, { id }) {
      const lido = cabecalhoDaLeitura.safeParse(
        await cabecalhoDaTranscricao(contexto.banco, contexto.titular, id),
      );
      if (!lido.success) return null;
      const inicio = Date.parse(lido.data.startedAt);
      const desde = new Date(inicio - 60 * 60 * 1000).toISOString();
      const ate = new Date(inicio + lido.data.durationMs + 60 * 60 * 1000).toISOString();
      const calendarios = fonte ? await fonte.calendarios(contexto) : [];
      const eventos = fonte
        ? await fonte.ocorrencias(contexto, {
            desde,
            ate,
            calendarios: calendarios.map((c) => c.id),
          })
        : [];
      const { rows } = await sql<{ calendar_id: string; occurrence_key: string; version: number }>`
        SELECT calendar_id, occurrence_key, version FROM meeting_event_links
        WHERE owner_id=${contexto.titular} AND document_id=${id}`.execute(contexto.banco);
      return {
        link: rows[0] ?? null,
        candidates: eventos.flatMap((evento) => {
          const calendario = calendarios.find((item) => item.id === evento.calendario);
          return calendario
            ? [
                {
                  calendar_id: evento.calendario,
                  calendar_name: calendario.nome,
                  occurrence_key: evento.ocorrencia,
                  occurrence_version: evento.versao,
                  title: evento.titulo,
                  starts_at: evento.inicio,
                  ends_at: evento.fim,
                },
              ]
            : [];
        }),
      };
    },
    montar: (dados) => dados,
  };
}
