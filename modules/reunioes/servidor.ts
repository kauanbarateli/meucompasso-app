import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { setTimeout as esperar } from "node:timers/promises";
import {
  cabecalhoDaTranscricao,
  excluirTranscricoesDoDrive,
  existeTranscricaoNoDrive,
  registrarTranscricaoNoDrive,
  revisarTranscricaoNoDrive,
  transcricaoParaIa,
  travarDrive,
  trechosDaTranscricaoNoDrive,
} from "@app/arquivos/servidor";
import { type Id, identificador } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import { normalizarTextoDaBusca, termosDaBusca } from "@app/base/termos-da-busca";
import {
  contaComAceite,
  type Diagnostico,
  descreverFalha,
  exigirCotaDeArquivo,
  exigirCotaDeGravacao,
  type FontesDaApi,
  Recusa,
} from "@app/servidor/api";
import {
  conferirClienteNaTransacao,
  IdentidadeOcupada,
  type Sessao,
} from "@app/servidor/identidade";
import { exigirModuloLigado } from "@app/servidor/interruptores";
import {
  agendar,
  type Consulta,
  type Contexto,
  definirServidor,
  parteDaContaPorId,
  reabrirCancelados,
  SEM_PENDENCIAS,
  type Trabalho,
  type Transacao,
  travarContadorDeMudancas,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  type AutorizacaoDeCalendario,
  type AutorizacaoManual,
  idDaPublicacao,
  pedidoDeOrigemDaTarefa,
  pedidoDeResumo,
  pedidoDeTranscricao,
  pedidoDeTranscricaoDaOcorrencia,
  pedidoDeTrechos,
  type Transcricao,
  validarAutorizacao,
  validarTranscricao,
} from "./contrato.ts";
import { permiteTranscricaoPorCalendario } from "./dominio.ts";
import { falasNaBusca, indexarTranscricao } from "./lib/busca.ts";
import { conexoesDeTranscricao, encerrarConexaoDeTranscricao } from "./lib/dispositivos.ts";
import type { FonteDeOcorrenciasDeTranscricao } from "./lib/fontes-de-calendario.ts";
import { inventario } from "./lib/inventario.ts";
import { FalhaDePublicacao, lerPedido } from "./lib/pedido.ts";
import { modeloDePromessas } from "./lib/regra-pessoal.ts";
import {
  type AoAlterarRegra,
  comandosDeCalendario,
  consultaDeRegrasDeTranscricao,
} from "./lib/regras-de-calendario.ts";
import { comandosDeResumo, consultarResumo, type PreverResumo } from "./lib/resumo.ts";
import {
  aproveitarSugestoes,
  comandosDeSugestoes,
  consultarOrigemDaTarefa,
  consultarSugestoes,
  TRABALHO_DA_PROCURA_POR_REGRA,
  TRABALHO_DAS_SUGESTOES,
} from "./lib/sugestoes.ts";
import { reuniaoVinculavel } from "./lib/vinculavel.ts";
import { comandosDeVinculo, consultaDeCandidatos } from "./lib/vinculo-manual.ts";

/** A montagem chama depois de conferir a permissão da fonte de reuniões. */
export function fonteReunioesParaPerguntas() {
  const comparavel = normalizarTextoDaBusca;
  const termosDe = (pergunta: string) =>
    termosDaBusca(pergunta).filter((termo) => !["reuniao", "reunioes"].includes(termo));
  // A janela mais rica conta cada termo uma vez, mesmo que ele apareça repetido.
  const inicioDaJanela = (texto: string, termos: readonly string[], limite: number) => {
    let normalizado = "";
    const inicios: number[] = [];
    const fins: number[] = [];
    let posicao = 0;
    for (const caractere of texto) {
      const parte = comparavel(caractere);
      for (let i = 0; i < parte.length; i++) {
        inicios.push(posicao);
        fins.push(posicao + caractere.length);
      }
      normalizado += parte;
      posicao += caractere.length;
    }
    const eventos: { inicio: number; fim: number; termo: string }[] = [];
    for (const termo of termos) {
      let indice = normalizado.indexOf(termo);
      while (indice >= 0) {
        const inicio = inicios[indice];
        const fim = fins[indice + termo.length - 1];
        if (inicio !== undefined && fim !== undefined) eventos.push({ inicio, fim, termo });
        indice = normalizado.indexOf(termo, indice + 1);
      }
    }
    eventos.sort((a, b) => a.inicio - b.inicio || a.fim - b.fim);
    const contagem = new Map<string, number>();
    let esquerda = 0;
    let melhor = 0;
    let inicio = 0;
    for (const [direita, evento] of eventos.entries()) {
      contagem.set(evento.termo, (contagem.get(evento.termo) ?? 0) + 1);
      while (esquerda <= direita && evento.fim - (eventos[esquerda]?.inicio ?? 0) > limite) {
        const removido = eventos[esquerda];
        if (removido) {
          const restante = (contagem.get(removido.termo) ?? 1) - 1;
          if (restante) contagem.set(removido.termo, restante);
          else contagem.delete(removido.termo);
        }
        esquerda++;
      }
      const primeiro = eventos[esquerda];
      if (primeiro && contagem.size > melhor) {
        melhor = contagem.size;
        const centro = Math.floor((primeiro.inicio + evento.fim) / 2);
        inicio = Math.max(0, Math.min(texto.length - limite, centro - Math.floor(limite / 2)));
      }
    }
    return inicio;
  };
  const recortar = (
    falas: readonly { id: string; text: string }[],
    idDasFalas: readonly string[],
    termos: readonly string[],
  ) => {
    const ids = new Set(idDasFalas);
    const candidatas = falas.flatMap((fala, posicao) => {
      if (!ids.has(fala.id)) return [];
      const texto = comparavel(fala.text);
      return [{ posicao, pontos: termos.filter((termo) => texto.includes(termo)).length }];
    });
    candidatas.sort((a, b) => b.pontos - a.pontos || a.posicao - b.posicao);
    // Duas posições ficam para o contexto, sem depender da quantidade de achadas descartadas.
    const indices = candidatas.slice(0, 98).map(({ posicao }) => posicao);
    const proximos = [...new Set(indices.flatMap((i) => [i - 1, i + 1]))].filter(
      (i) => i >= 0 && i < falas.length && !indices.includes(i),
    );
    const escolhidos: { posicao: number; id: string; texto: string }[] = [];
    let disponivel = 16000;
    let parcial = candidatas.length > indices.length;
    for (const posicao of [...indices, ...proximos]) {
      const fala = falas[posicao];
      if (!fala) continue;
      if (!disponivel || escolhidos.length === 100) {
        if (ids.has(fala.id)) parcial = true;
        continue;
      }
      const limite = ids.has(fala.id)
        ? Math.min(
            disponivel,
            Math.max(1, Math.floor((proximos.length ? 14000 : 16000) / indices.length)),
          )
        : disponivel;
      const inicio =
        ids.has(fala.id) && fala.text.length > limite
          ? inicioDaJanela(fala.text, termos, limite)
          : 0;
      const texto = fala.text.slice(inicio, inicio + limite);
      if (ids.has(fala.id) && texto.length < fala.text.length) parcial = true;
      escolhidos.push({ posicao, id: fala.id, texto });
      disponivel -= texto.length;
    }
    escolhidos.sort((a, b) => a.posicao - b.posicao);
    return { falas: escolhidos.map(({ id, texto }) => ({ id, texto })), parcial };
  };
  return {
    async procurar(
      contexto: Contexto,
      pergunta: string,
    ): Promise<readonly Id[] | { registros: readonly Id[]; parcial: boolean }> {
      const termos = termosDe(pergunta);
      if (!termos.length) return [];
      const filtro = sql.join(
        termos.map((termo) => sql`i.words LIKE ${`% ${termo}%`}`),
        sql` OR `,
      );
      const relevancia = sql.join(
        termos.map(
          (termo) => sql`CASE WHEN bool_or(i.words LIKE ${`% ${termo}%`}) THEN 1 ELSE 0 END`,
        ),
        sql` + `,
      );
      const { rows } = await sql<{ transcript_id: Id; falas: string[] }>`
        SELECT i.transcript_id, array_agg(i.id) AS falas FROM meeting_search_entries i
        JOIN meeting_publications p ON p.owner_id=i.owner_id AND p.document_id=i.transcript_id AND p.withdrawn_at IS NULL
        JOIN drive_transcripts t ON t.owner_id=i.owner_id AND t.id=i.transcript_id
          AND t.version=i.source_revision
        WHERE i.owner_id=${contexto.titular} AND (${filtro})
        GROUP BY i.transcript_id ORDER BY (${relevancia}) DESC, i.transcript_id LIMIT 21`.execute(
        contexto.banco,
      );
      let parcial = rows.length > 20;
      const registros: Id[] = [];
      for (const linha of rows.slice(0, 20)) {
        const transcricao = await transcricaoParaIa(
          contexto.banco,
          contexto.titular,
          linha.transcript_id,
        );
        if (!transcricao) continue;
        const recorte = recortar(transcricao.utterances, linha.falas, termos);
        if (!recorte.falas.length) continue;
        parcial ||= recorte.parcial;
        registros.push(linha.transcript_id);
      }
      return { registros, parcial };
    },
    async referenciar(contexto: Contexto, registro: Id) {
      const { rows } = await sql<{ id: string }>`SELECT id FROM meeting_publications
        WHERE owner_id = ${contexto.titular} AND document_id = ${registro} AND withdrawn_at IS NULL`.execute(
        contexto.banco,
      );
      if (!rows.length || !(await transcricaoParaIa(contexto.banco, contexto.titular, registro)))
        return null;
      return {
        titulo: "Transcrição da reunião",
        destino: `/drive?transcricao=${encodeURIComponent(registro)}`,
      };
    },
    async ler(contexto: Contexto, registros: readonly Id[], pergunta?: string) {
      if (registros.length !== 1 || !registros[0] || !pergunta) return null;
      const termos = termosDe(pergunta);
      if (!termos.length) return null;
      const transcricao = await transcricaoParaIa(contexto.banco, contexto.titular, registros[0]);
      if (!transcricao) return null;
      const filtro = sql.join(
        termos.map((termo) => sql`i.words LIKE ${`% ${termo}%`}`),
        sql` OR `,
      );
      const { rows } = await sql<{ id: string }>`SELECT i.id FROM meeting_search_entries i
        JOIN meeting_publications p ON p.owner_id=i.owner_id AND p.document_id=i.transcript_id AND p.withdrawn_at IS NULL
        JOIN drive_transcripts t ON t.owner_id=i.owner_id AND t.id=i.transcript_id AND t.version=i.source_revision
        WHERE i.owner_id=${contexto.titular} AND i.transcript_id=${registros[0]} AND (${filtro})`.execute(
        contexto.banco,
      );
      const recorte = recortar(
        transcricao.utterances,
        rows.map(({ id }) => id),
        termos,
      );
      return recorte.falas.length ? JSON.stringify(recorte.falas) : null;
    },
  };
}

/** TB03 chama esta porta na transação da revisão ou da retirada, sob a trava do titular. */
export async function apagarDerivadosDaTranscricao(
  contexto: Contexto,
  transcricao: string,
  novaRevisao: number,
): Promise<void> {
  if (!Number.isSafeInteger(novaRevisao) || novaRevisao < 1)
    throw new RangeError("Revisão inválida.");
  await travarContadorDeMudancas(contexto);
  await sql`DELETE FROM meeting_search_entries WHERE owner_id = ${contexto.titular} AND transcript_id = ${transcricao}`.execute(
    contexto.banco,
  );
  // A procura que continua valendo para o texto novo fica; o resto do derivado sai.
  const aproveitada = await aproveitarSugestoes(contexto, transcricao, novaRevisao);
  await sql`DELETE FROM meeting_derivatives
    WHERE owner_id = ${contexto.titular} AND transcript_id = ${transcricao}
      ${aproveitada ? sql`AND kind <> 'sugestoes'` : sql``}`.execute(contexto.banco);
  await sql`UPDATE meeting_summary_state SET status = 'desatualizado', source_revision = ${novaRevisao},
      request_id = NULL, estimated_cents = NULL, version = version + 1, changed_at = ${contexto.agora}, changed_channel = 'trabalho'
    WHERE owner_id = ${contexto.titular} AND id = ${transcricao}`.execute(contexto.banco);
}

/** A retomada não depende de um trabalho que a limpeza já tenha removido. */
export async function retomarResumosDaReuniao(contexto: Contexto) {
  await travarContadorDeMudancas(contexto);
  // O resumo e a procura de tarefas ficam parados do mesmo jeito.
  for (const [andamento, trabalhos] of [
    [sql.table("meeting_summary_state"), ["resumo_reuniao"]],
    [
      sql.table("meeting_suggestion_state"),
      [TRABALHO_DAS_SUGESTOES, TRABALHO_DA_PROCURA_POR_REGRA],
    ],
  ] as const)
    await sql`
      UPDATE ${andamento} s SET status='falhou', request_id=NULL, version=s.version+1,
        changed_at=${contexto.agora}, changed_channel='trabalho'
      WHERE s.owner_id=${contexto.titular} AND s.status IN ('gerando','executando')
        AND NOT EXISTS (
          SELECT 1 FROM jobs j WHERE j.owner_id=s.owner_id AND j.id=s.request_id
            AND j.kind='assistente' AND j.entity_type = ANY(${[...trabalhos]})
            AND (
              (j.status='running' AND j.lease_until > ${contexto.agora})
              OR (s.status='gerando' AND (j.status='pending' OR
                (j.status='canceled' AND j.error_code='modulo_desativado')))
            )
        )
    `.execute(contexto.banco);
}

export const CAPACIDADE_DE_PUBLICACAO = "transcricoes.publicar";
export const CAPACIDADE_DE_RETIRADA = "transcricoes.retirar";
const CAPACIDADE_DE_OCORRENCIAS = "transcricoes.ocorrencias";

const PUBLICACOES = "/api/v1/timbro/publications";
const TRANSCRICOES = "/api/v1/timbro/transcripts";
const CONTA_LIGADA = "/api/v1/timbro/account";
const OCORRENCIAS = "/api/v1/timbro/occurrences";
export const CAMINHOS_DO_TIMBRO = [PUBLICACOES, TRANSCRICOES, CONTA_LIGADA, OCORRENCIAS] as const;

function idNoCaminho(caminho: string, prefixo: string) {
  const id = caminho.slice(prefixo.length + 1);
  return caminho.startsWith(`${prefixo}/`) && !id.includes("/") ? id : undefined;
}

interface Publicacao {
  id: string;
  session_id: string;
  notice_version: string;
  document_id: string | null;
  version: number;
  digest: Buffer | null;
  mode: "manual" | "calendar";
  rule_id: string | null;
  rule_version: number | null;
  occurrence_ref: string | null;
  device_id: string | null;
  take_over: boolean;
  after_withdrawal: boolean;
  withdrawn_at: Date | null;
}

type TitularDaPublicacao = Pick<Sessao, "titular" | "cliente" | "aparelho">;

/** O cliente é o mesmo em todos os Macs: quem distingue a instalação é o aparelho. */
const instalacaoDe = (sessao: TitularDaPublicacao) => sessao.aparelho ?? sessao.cliente;

const daMesmaInstalacao = (publicacao: Publicacao, sessao: TitularDaPublicacao) =>
  publicacao.device_id === null || publicacao.device_id === instalacaoDe(sessao);

async function buscarPublicacao(banco: Transacao, sessao: TitularDaPublicacao, id: string) {
  const {
    rows: [publicacao],
  } = await sql<Publicacao>`
    SELECT id, session_id, notice_version, document_id, version, digest, mode, rule_id,
      rule_version, occurrence_ref, device_id, take_over, after_withdrawal, withdrawn_at
    FROM meeting_publications
    WHERE owner_id = ${sessao.titular} AND client_id = ${sessao.cliente} AND id = ${id}
  `.execute(banco);
  return publicacao;
}

async function lerPublicacao(banco: Transacao, sessao: TitularDaPublicacao, id: string) {
  const publicacao = await buscarPublicacao(banco, sessao, id);
  if (!publicacao) throw new Recusa("nao_encontrado");
  return publicacao;
}

interface Recebida {
  version: number;
  document_id: Id;
  device_id: string | null;
}

/** A atual é a maior revisão recebida e não retirada da sessão, por qualquer instalação. */
async function revisaoRecebida(banco: Transacao, titular: Sessao["titular"], sessao: string) {
  const {
    rows: [atual],
  } = await sql<Recebida>`
    SELECT version, document_id, device_id FROM meeting_publications
    WHERE owner_id = ${titular} AND session_id = ${sessao} AND document_id IS NOT NULL
      AND withdrawn_at IS NULL
    ORDER BY version DESC LIMIT 1
  `.execute(banco);
  return atual;
}

/** A ordem do contrato: retirada, revisão antiga, salto e, só então, o emissor. */
async function conferirSequencia(
  banco: Transacao,
  sessao: TitularDaPublicacao,
  reuniao: string,
  atual: Recebida | undefined,
  { revisao, troca }: { revisao: number; troca: boolean },
) {
  if (atual && !(await existeTranscricaoNoDrive(banco, sessao.titular, atual.document_id))) {
    throw new FalhaDePublicacao(410, "reuniao_retirada");
  }
  // Depois da retirada a contagem recomeça em 1, pelo gesto da pessoa. Uma revisão seguinte sem
  // nada recebido é de antes dela, como a correção feita sem rede: não se volta a contar.
  if (!atual && revisao > 1 && (await reuniaoRetirada(banco, sessao.titular, reuniao))) {
    throw new FalhaDePublicacao(410, "reuniao_retirada");
  }
  const corrente = atual?.version ?? 0;
  if (revisao <= corrente) throw new FalhaDePublicacao(409, "revisao_antiga", corrente);
  // Com o número: depois de uma cópia restaurada, o aplicativo volta a contar daqui.
  if (revisao > corrente + 1) throw new FalhaDePublicacao(409, "revisao_indisponivel", corrente);
  if (atual?.device_id && atual.device_id !== instalacaoDe(sessao) && !troca) {
    throw new FalhaDePublicacao(409, "outro_emissor");
  }
}

function estado(publicacao: Publicacao) {
  return {
    publicationId: publicacao.id,
    sessionId: publicacao.session_id,
    ...(publicacao.document_id
      ? { documentId: publicacao.document_id, revision: publicacao.version, status: "received" }
      : { status: "authorized" }),
  };
}

const retirada = (publicacao: Publicacao) => ({
  publicationId: publicacao.id,
  sessionId: publicacao.session_id,
  status: "revoked",
});

async function estadoAtual(banco: Transacao, titular: Sessao["titular"], publicacao: Publicacao) {
  if (
    publicacao.withdrawn_at ||
    (publicacao.document_id &&
      !(await existeTranscricaoNoDrive(banco, titular, publicacao.document_id)))
  ) {
    return retirada(publicacao);
  }
  if (publicacao.document_id) {
    const { rows } = await sql`SELECT 1 FROM meeting_search_entries
      WHERE owner_id=${titular} AND transcript_id=${publicacao.document_id}
        AND source_revision=${publicacao.version} LIMIT 1`.execute(banco);
    if (rows.length) return { ...estado(publicacao), status: "searchable" };
  }
  return estado(publicacao);
}

async function reuniaoRetirada(banco: Transacao, titular: Sessao["titular"], sessao: string) {
  const { rows } = await sql`
    SELECT 1 FROM meeting_withdrawals WHERE owner_id = ${titular} AND session_id = ${sessao}
  `.execute(banco);
  return rows.length > 0;
}

/**
 * Retira a reunião inteira: o marcador e o fim do texto na mesma transação. O que sobra em
 * outros lugares sai pelo trabalho agendado aqui (ADR 0120).
 */
async function retirarReuniao(contexto: Contexto, sessao: string) {
  const { banco, titular, agora } = contexto;
  await sql`
    INSERT INTO meeting_withdrawals (owner_id, session_id, withdrawn_at)
    VALUES (${titular}, ${sessao}, ${agora})
    ON CONFLICT (owner_id, session_id)
      DO UPDATE SET withdrawn_at = excluded.withdrawn_at, recorded_at = NULL
  `.execute(banco);
  const { rows } = await sql<{ document_id: Id | null }>`
    UPDATE meeting_publications SET withdrawn_at = ${agora}
    WHERE owner_id = ${titular} AND session_id = ${sessao} AND withdrawn_at IS NULL
    RETURNING document_id
  `.execute(banco);
  await excluirTranscricoesDoDrive(
    contexto,
    rows.flatMap(({ document_id }) => (document_id ? [document_id] : [])),
  );
  await agendar(contexto, {
    id: randomUUID() as Id,
    modulo: "reunioes",
    tipo: "retirada",
    entidade: sessao as Id,
  });
}

async function retirar(contexto: Contexto, sessao: TitularDaPublicacao, id: string) {
  const publicacao = await lerPublicacao(contexto.banco, sessao, id);
  // Repetir, ou retirar uma publicação já retirada, não alcança o que foi enviado depois.
  if (!publicacao.withdrawn_at) await retirarReuniao(contexto, publicacao.session_id);
  return retirada(publicacao);
}

async function conferirCalendario(
  contexto: Contexto,
  sessao: TitularDaPublicacao,
  dados: Pick<AutorizacaoDeCalendario, "ruleId" | "ruleVersion" | "occurrenceRef">,
  fonte: FonteDeOcorrenciasDeTranscricao | undefined,
) {
  if (!fonte || !sessao.aparelho || !idDaPublicacao.safeParse(dados.occurrenceRef).success)
    throw new FalhaDePublicacao(403, "calendario_indisponivel");
  const { rows } = await sql<{
    titular: string;
    regra: string;
    versao_da_regra: number;
    calendario: string;
    ativa: boolean;
    instalacao: string;
    ocorrencia: string;
    versao_da_ocorrencia: string;
    inicio: Date;
    fim: Date;
    expira: Date;
    versao_referencia: number;
  }>`SELECT r.owner_id AS titular, r.id AS regra, r.version AS versao_da_regra,
      r.calendar_id AS calendario, r.enabled AS ativa, o.device_id AS instalacao,
      o.occurrence_key AS ocorrencia, o.occurrence_version AS versao_da_ocorrencia,
      o.starts_at AS inicio, o.ends_at AS fim, o.expires_at AS expira, o.rule_version AS versao_referencia
    FROM meeting_calendar_rules r JOIN meeting_occurrence_refs o
      ON o.owner_id = r.owner_id AND o.rule_id = r.id
    WHERE r.owner_id = ${contexto.titular} AND r.id = ${dados.ruleId} AND o.id = ${dados.occurrenceRef}
    FOR UPDATE OF r, o`.execute(contexto.banco);
  const linha = rows[0];
  if (!linha) throw new FalhaDePublicacao(403, "calendario_indisponivel");
  const atual = await fonte.ocorrencia(contexto, {
    calendario: linha.calendario,
    ocorrencia: linha.ocorrencia,
    desde: new Date(linha.inicio.getTime() - 1).toISOString(),
    ate: new Date(linha.fim.getTime() + 1).toISOString(),
  });
  if (
    !atual.existe ||
    !atual.versao ||
    !permiteTranscricaoPorCalendario(
      {
        titular: contexto.titular,
        instalacao: sessao.aparelho,
        regra: dados.ruleId,
        versaoDaRegra: dados.ruleVersion,
        ocorrencia: linha.ocorrencia,
        versaoDaOcorrencia: atual.versao,
        agoraMs: Date.parse(contexto.agora),
      },
      {
        titular: linha.titular,
        id: linha.regra,
        versao: linha.versao_da_regra,
        calendario: linha.calendario,
        ativa: linha.ativa,
      },
      {
        titular: linha.titular,
        instalacao: linha.instalacao,
        regra: linha.regra,
        versaoDaRegra: linha.versao_referencia,
        calendario: linha.calendario,
        ocorrencia: linha.ocorrencia,
        versaoDaOcorrencia: linha.versao_da_ocorrencia,
        fimMs: linha.fim.getTime(),
        expiraMs: linha.expira.getTime(),
      },
    )
  )
    throw new FalhaDePublicacao(403, "calendario_indisponivel");
}

async function autorizar(
  contexto: Contexto,
  sessao: TitularDaPublicacao,
  id: string,
  dados: AutorizacaoManual | AutorizacaoDeCalendario,
  fonte: FonteDeOcorrenciasDeTranscricao | undefined,
) {
  const { banco, agora } = contexto;
  if (dados.mode === "calendar") await conferirCalendario(contexto, sessao, dados, fonte);
  const pedida = { revisao: dados.revision ?? 1, troca: dados.takeOver ?? false };
  // A regra por calendário não tem o campo: depois da retirada, ela é sempre recusada.
  const reenvio = dados.mode === "manual" && (dados.afterWithdrawal ?? false);
  if (!(await buscarPublicacao(banco, sessao, id))) {
    // Depois da retirada, só o gesto de enviar de novo autoriza, de qualquer instalação.
    if (!reenvio && (await reuniaoRetirada(banco, sessao.titular, dados.sessionId))) {
      throw new FalhaDePublicacao(410, "reuniao_retirada");
    }
    const atual = await revisaoRecebida(banco, sessao.titular, dados.sessionId);
    await conferirSequencia(banco, sessao, dados.sessionId, atual, pedida);
    await sql`
      INSERT INTO meeting_publications
        (owner_id, id, session_id, client_id, mode, notice_version, authorized_at, version, device_id,
         take_over, after_withdrawal, rule_id, rule_version, occurrence_ref)
      VALUES (${sessao.titular}, ${id}, ${dados.sessionId}, ${sessao.cliente}, ${dados.mode},
        ${dados.noticeVersion}, ${agora}, ${pedida.revisao}, ${instalacaoDe(sessao)}, ${pedida.troca},
        ${reenvio},
        ${dados.mode === "calendar" ? dados.ruleId : null}, ${dados.mode === "calendar" ? dados.ruleVersion : null},
        ${dados.mode === "calendar" ? dados.occurrenceRef : null})
      ON CONFLICT (owner_id, id) DO NOTHING
    `.execute(banco);
  }
  // Repetir a mesma autorização vale mesmo depois de revisão mais nova: ela não grava texto.
  const publicacao = await lerPublicacao(banco, sessao, id);
  if (publicacao.withdrawn_at) throw new FalhaDePublicacao(410, "reuniao_retirada");
  if (
    publicacao.session_id !== dados.sessionId ||
    publicacao.notice_version !== dados.noticeVersion ||
    publicacao.version !== pedida.revisao ||
    publicacao.take_over !== pedida.troca ||
    publicacao.after_withdrawal !== reenvio ||
    !daMesmaInstalacao(publicacao, sessao) ||
    publicacao.mode !== dados.mode ||
    (dados.mode === "calendar" &&
      (publicacao.rule_id !== dados.ruleId ||
        publicacao.rule_version !== dados.ruleVersion ||
        publicacao.occurrence_ref !== dados.occurrenceRef ||
        publicacao.device_id !== sessao.aparelho))
  ) {
    throw new FalhaDePublicacao(409, "autorizacao_diferente");
  }
  return estadoAtual(banco, sessao.titular, publicacao);
}

async function revisarDocumento(
  contexto: Contexto,
  documento: Id,
  dados: Transcricao,
  json: string,
) {
  const revisado = await revisarTranscricaoNoDrive(contexto, {
    id: documento,
    revisao: dados.revision,
    json,
    bytes: Buffer.byteLength(json, "utf8"),
  });
  if (!revisado) throw new FalhaDePublicacao(410, "reuniao_retirada");
  await apagarDerivadosDaTranscricao(contexto, documento, dados.revision);
  return documento;
}

async function criarDocumento(
  contexto: Contexto,
  dados: Transcricao,
  json: string,
  ids: FontesDaApi["ids"],
) {
  const id = ids.novo();
  const registrado = await registrarTranscricaoNoDrive(contexto, {
    id,
    pasta: ids.novo(),
    mes: dados.startedAt.slice(0, 7),
    titulo: dados.title,
    json,
    bytes: Buffer.byteLength(json, "utf8"),
  });
  if (!registrado) throw new FalhaDePublicacao(409, "drive_indisponivel");
  return id;
}

/** Um preparo que ainda espera já vai ler o texto novo: só agenda outro se não houver. */
async function agendarPreparo(contexto: Contexto, documento: Id, id: Id) {
  const { rows } = await sql`
    SELECT 1 FROM jobs WHERE owner_id = ${contexto.titular} AND kind = 'reunioes'
      AND entity_type = 'transcricao' AND entity_id = ${documento} AND status = 'pending'
  `.execute(contexto.banco);
  if (rows.length) {
    await sql`UPDATE jobs SET run_at = NULL, version = version + 1 WHERE owner_id = ${contexto.titular}
      AND kind = 'reunioes' AND entity_type = 'transcricao' AND entity_id = ${documento}
      AND status = 'pending'`.execute(contexto.banco);
    return;
  }
  // A mesma fila prepara o índice da revisão atual.
  await agendar(contexto, { id, modulo: "reunioes", tipo: "transcricao", entidade: documento });
}

async function publicar(
  contexto: Contexto,
  sessao: TitularDaPublicacao,
  dados: Transcricao,
  chave: string,
  fontes: Pick<FontesDaApi, "chave" | "ids" | "cotasDeContaNova">,
  {
    ocorrencias: fonte,
    aoChegar,
  }: {
    ocorrencias: FonteDeOcorrenciasDeTranscricao | undefined;
    aoChegar: ((contexto: Contexto, documento: Id) => Promise<void>) | undefined;
  },
) {
  const { banco, titular } = contexto;
  const atual = await lerPublicacao(banco, sessao, dados.publicationId);
  if (atual.session_id !== dados.sessionId || !daMesmaInstalacao(atual, sessao))
    throw new Recusa("nao_encontrado");
  if (atual.mode === "calendar") {
    if (
      !atual.rule_id ||
      !atual.rule_version ||
      !atual.occurrence_ref ||
      atual.device_id !== sessao.aparelho
    )
      throw new FalhaDePublicacao(403, "calendario_indisponivel");
    await conferirCalendario(
      contexto,
      sessao,
      {
        ruleId: atual.rule_id,
        ruleVersion: atual.rule_version,
        occurrenceRef: atual.occurrence_ref,
      },
      fonte,
    );
  }
  // Uma entrega pedida antes da retirada é recusada de vez, mesmo com a chave já usada.
  if (atual.withdrawn_at) throw new FalhaDePublicacao(410, "reuniao_retirada");

  // O validador devolve os campos na ordem do esquema, preservando a ordem das listas.
  const json = JSON.stringify(dados);
  const digest = createHmac("sha256", fontes.chave)
    .update(JSON.stringify([titular, sessao.cliente]))
    .update(json)
    .digest();
  const {
    rows: [repeticao],
  } = await sql<{ publication_id: string }>`
    SELECT publication_id FROM meeting_delivery_keys
    WHERE owner_id = ${titular} AND client_id = ${sessao.cliente} AND id = ${chave}
  `.execute(banco);
  // Só a mesma chave com o mesmo conteúdo é repetição: devolve o recibo original, mesmo depois
  // de uma revisão mais nova. Outra chave concorre como qualquer entrega.
  if (repeticao) {
    if (
      repeticao.publication_id !== dados.publicationId ||
      !atual.digest ||
      !timingSafeEqual(atual.digest, digest)
    ) {
      throw new FalhaDePublicacao(409, "conteudo_diferente");
    }
    if (atual.document_id && !(await existeTranscricaoNoDrive(banco, titular, atual.document_id))) {
      throw new FalhaDePublicacao(410, "reuniao_retirada");
    }
    return estado(atual);
  }

  const anterior = await revisaoRecebida(banco, titular, dados.sessionId);
  await conferirSequencia(banco, sessao, dados.sessionId, anterior, {
    revisao: dados.revision,
    troca: atual.take_over,
  });
  // O texto é o da revisão que a pessoa autorizou.
  if (dados.revision !== atual.version) {
    throw new FalhaDePublicacao(409, "revisao_indisponivel", anterior?.version ?? 0);
  }

  const cotas = fontes.cotasDeContaNova?.() ?? null;
  await exigirCotaDeGravacao(contexto, cotas);
  const { rows: tamanhos } = anterior
    ? await sql<{ total: string }>`SELECT stored_size::text AS total FROM drive_transcripts
        WHERE owner_id = ${titular} AND id = ${anterior.document_id}`.execute(banco)
    : { rows: [] };
  const anteriorBytes = Number(tamanhos[0]?.total ?? 0);
  await exigirCotaDeArquivo(
    banco,
    titular,
    cotas,
    Buffer.byteLength(json, "utf8"),
    null,
    anteriorBytes,
  );
  const documento = anterior
    ? await revisarDocumento(contexto, anterior.document_id, dados, json)
    : await criarDocumento(contexto, dados, json, fontes.ids);
  await sql`
    UPDATE meeting_publications SET document_id = ${documento}, digest = ${digest}
    WHERE owner_id = ${titular} AND id = ${atual.id} AND client_id = ${sessao.cliente}
  `.execute(banco);
  await agendarPreparo(contexto, documento, fontes.ids.novo());
  await aoChegar?.(contexto, documento);
  await sql`
    INSERT INTO meeting_delivery_keys (owner_id, client_id, id, publication_id, received_at)
    VALUES (${titular}, ${sessao.cliente}, ${chave}, ${atual.id}, clock_timestamp())
  `.execute(banco);
  return estado({ ...atual, document_id: documento });
}

/** Pergunta usada pela montagem para manter sincronizado um calendário autorizado. */
export async function calendarioComTranscricaoAutorizada(contexto: Contexto, calendario: string) {
  const { rows } = await sql`SELECT 1 FROM meeting_calendar_rules
    WHERE owner_id = ${contexto.titular} AND calendar_id = ${calendario} AND enabled = true`.execute(
    contexto.banco,
  );
  return rows.length > 0;
}

export type {
  FonteDeOcorrenciasDeTranscricao,
  OcorrenciaDoCalendario,
} from "./lib/fontes-de-calendario.ts";

/** Medidas de transcrições para a cota comum, lidas sob a trava da conta. */
export async function gravacoesDeTranscricao(contexto: Contexto): Promise<number> {
  const { rows } = await sql<{
    total: string;
  }>`SELECT count(*)::text AS total FROM meeting_delivery_keys
    WHERE owner_id = ${contexto.titular} AND received_at >=
      (date_trunc('day', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`.execute(
    contexto.banco,
  );
  return Number(rows[0]?.total ?? 0);
}

export async function bytesDeTranscricao(banco: Transacao, titular: Id): Promise<number> {
  const { rows } = await sql<{ total: string }>`SELECT coalesce(sum(stored_size), 0)::text AS total
    FROM drive_transcripts WHERE owner_id = ${titular}`.execute(banco);
  return Number(rows[0]?.total ?? 0);
}

export function criarApiDoTimbro(
  fontes: FontesDaApi,
  {
    recebimentoAtivo = true,
    fonteDeOcorrencias,
    aoChegarTranscricao,
  }: {
    recebimentoAtivo?: boolean;
    fonteDeOcorrencias?: FonteDeOcorrenciasDeTranscricao;
    /** Na transação da publicação, com o documento já gravado. */
    aoChegarTranscricao?: (contexto: Contexto, documento: Id) => Promise<void>;
  } = {},
) {
  return {
    async tratar(pedido: Request): Promise<Response> {
      const inicio = performance.now();
      const consulta = pedido.method === "GET";
      const nota: Diagnostico = {
        evento: consulta ? "consulta" : "comando",
        nome: "publicacaoDeTranscricao",
        canal: null,
        codigo: "ok",
        duracao_ms: 0,
        request_id: fontes.ids.novo(),
      };
      const headers = { "cache-control": "no-store" };
      try {
        const sessao = await fontes.sessoes.sessaoDe(pedido, fontes.relogio.agora(), {
          renovar: false,
        });
        if (!sessao) throw new Recusa("sem_sessao");
        nota.canal = sessao.canal;
        const caminho = new URL(pedido.url).pathname;
        const listaDeOcorrencias = caminho === OCORRENCIAS && pedido.method === "GET";
        const capacidade = listaDeOcorrencias
          ? CAPACIDADE_DE_OCORRENCIAS
          : pedido.method === "DELETE"
            ? CAPACIDADE_DE_RETIRADA
            : CAPACIDADE_DE_PUBLICACAO;
        if (
          sessao.canal !== "timbro" ||
          sessao.capacidades === "todas" ||
          !sessao.capacidades.has(capacidade)
        ) {
          await fontes.banco.lerComoPessoa(sessao.titular, (banco) =>
            contaComAceite(fontes, banco, sessao.titular),
          );
          throw new Recusa("sem_permissao");
        }
        await fontes.interruptores?.exigirModulo({ id: "reunioes" });
        // Desativado pela pessoa, o Timbro não publica nem retira; o que já chegou se lê.
        if (!consulta)
          await fontes.banco.lerComoPessoa(sessao.titular, (banco) =>
            exigirModuloLigado(
              fontes.interruptores,
              { id: "reunioes" },
              { banco, titular: sessao.titular },
            ),
          );
        if (caminho === CONTA_LIGADA && pedido.method === "GET") {
          const conta = await fontes.banco.lerComoPessoa(sessao.titular, async (banco) => {
            await contaComAceite(fontes, banco, sessao.titular);
            const { rows } = await sql<{
              name: string;
              email: string | null;
              last_received_at: Date | null;
            }>`
              SELECT p.name, p.email, (
                SELECT max(received_at) FROM meeting_delivery_keys
                WHERE owner_id = ${sessao.titular} AND client_id = ${sessao.cliente}
              ) AS last_received_at FROM current_owner_profile() p
            `.execute(banco);
            return rows[0];
          });
          if (!conta) throw new Recusa("sem_sessao");
          const primeiro = conta.email
            ? (Array.from(conta.email.split("@")[0] ?? "")[0] ?? "*")
            : null;
          return Response.json(
            {
              name: conta.name,
              email: primeiro === null ? null : `${primeiro}***@***`,
              lastReceivedAt: conta.last_received_at?.toISOString() ?? null,
              acceptedContractVersions: [1],
            },
            { headers },
          );
        }
        if (listaDeOcorrencias) {
          if (!fonteDeOcorrencias || !sessao.aparelho) throw new Recusa("sem_permissao");
          const fonte = fonteDeOcorrencias;
          const aparelho = sessao.aparelho;
          const ocorrencias = await fontes.banco.comoPessoa(sessao.titular, async (banco) => {
            const { fuso } = await contaComAceite(fontes, banco, sessao.titular);
            const agora = fontes.relogio.agora();
            const contexto: Contexto = { banco, titular: sessao.titular, agora, fuso };
            await travarDrive(contexto);
            await exigirModuloLigado(fontes.interruptores, { id: "reunioes" }, contexto);
            const recusa = await conferirClienteNaTransacao(
              banco,
              pedido,
              sessao,
              capacidade,
              agora,
            );
            if (recusa) throw new Recusa(recusa);
            const { rows: regras } = await sql<{
              id: string;
              calendar_id: string;
              version: number;
            }>`
              SELECT id, calendar_id, version FROM meeting_calendar_rules
              WHERE owner_id = ${sessao.titular} AND enabled = true FOR SHARE`.execute(banco);
            if (!regras.length) return [];
            const nomes = await fonte.calendarios(contexto);
            const ate = new Date(Date.parse(agora) + 24 * 60 * 60 * 1000).toISOString();
            const candidatas = await fonte.ocorrencias(contexto, {
              desde: agora,
              ate,
              calendarios: regras.map((regra) => regra.calendar_id),
            });
            if (candidatas.length > 1000) throw new Recusa("indisponivel");
            await sql`DELETE FROM meeting_occurrence_refs WHERE owner_id = ${sessao.titular} AND expires_at <= ${agora}`.execute(
              banco,
            );
            const resultado = [];
            for (const item of candidatas) {
              const regra = regras.find((valor) => valor.calendar_id === item.calendario);
              const calendario = nomes.find((valor) => valor.id === item.calendario);
              const inicioMs = Date.parse(item.inicio),
                fimMs = Date.parse(item.fim);
              if (
                !regra ||
                !calendario ||
                !Number.isFinite(inicioMs) ||
                !Number.isFinite(fimMs) ||
                inicioMs > Date.parse(ate) ||
                fimMs <= Date.parse(agora) ||
                fimMs <= inicioMs ||
                !item.versao
              )
                continue;
              const id = fontes.ids.novo();
              const expira = new Date(fimMs + 30 * 24 * 60 * 60 * 1000).toISOString();
              await sql`INSERT INTO meeting_occurrence_refs
                (owner_id,id,rule_id,rule_version,device_id,occurrence_key,occurrence_version,starts_at,ends_at,expires_at)
                VALUES (${sessao.titular},${id},${regra.id},${regra.version},${aparelho},${item.ocorrencia},${item.versao},${item.inicio},${item.fim},${expira})`.execute(
                banco,
              );
              resultado.push({
                occurrenceRef: id,
                ruleId: regra.id,
                ruleVersion: regra.version,
                calendarName: calendario.nome,
                title: item.titulo,
                startsAt: item.inicio,
                endsAt: item.fim,
              });
            }
            return resultado;
          });
          return Response.json({ occurrences: ocorrencias }, { headers });
        }
        const publicacao = idNoCaminho(caminho, PUBLICACOES);
        const envio = pedido.method === "PUT" ? idNoCaminho(caminho, TRANSCRICOES) : undefined;
        const id = envio ?? publicacao;
        if (!id || !["GET", "PUT", "DELETE"].includes(pedido.method)) {
          throw new Recusa("nao_encontrado");
        }
        if (!idDaPublicacao.safeParse(id).success) {
          throw new FalhaDePublicacao(400, "mensagem_invalida");
        }
        if (pedido.method === "PUT") {
          await fontes.banco.lerComoPessoa(sessao.titular, (banco) =>
            contaComAceite(fontes, banco, sessao.titular),
          );
        }
        const ler = () =>
          lerPedido(pedido, (bytes) => {
            nota.contagem = bytes;
          });
        const gravar = async <T>(acao: (contexto: Contexto) => Promise<T>) => {
          for (let tentativa = 0; tentativa < 10; tentativa++) {
            try {
              return await fontes.banco.comoPessoa(sessao.titular, async (banco) => {
                const { fuso } = await contaComAceite(fontes, banco, sessao.titular);
                const contexto = {
                  banco,
                  titular: sessao.titular,
                  agora: fontes.relogio.agora(),
                  fuso,
                };
                await travarDrive(contexto);
                const recusa = await conferirClienteNaTransacao(
                  banco,
                  pedido,
                  sessao,
                  capacidade,
                  fontes.relogio.agora(),
                );
                if (recusa) throw new Recusa(recusa);
                return acao(contexto);
              });
            } catch (erro) {
              if (!(erro instanceof IdentidadeOcupada)) throw erro;
              await esperar(50);
            }
          }
          throw new Recusa("indisponivel");
        };

        if (envio) {
          if (!recebimentoAtivo) throw new Recusa("indisponivel");
          const chave = idDaPublicacao.safeParse(pedido.headers.get("idempotency-key"));
          if (!chave.success) throw new FalhaDePublicacao(400, "chave_invalida");
          const entrada = validarTranscricao(await ler());
          if (entrada.code !== undefined) throw new FalhaDePublicacao(422, entrada.code);
          const dados = entrada.dados;
          nota.revisao = dados.revision;
          if (dados.sessionId !== id) throw new FalhaDePublicacao(422, "sessao_diferente");
          const resposta = await gravar((contexto) =>
            publicar(contexto, sessao, dados, chave.data, fontes, {
              ocorrencias: fonteDeOcorrencias,
              aoChegar: aoChegarTranscricao,
            }),
          );
          return Response.json(resposta, { headers });
        }
        if (pedido.method === "PUT") {
          const entrada = validarAutorizacao(await ler());
          if (entrada.code !== undefined) throw new FalhaDePublicacao(422, entrada.code);
          const dados = entrada.dados;
          const resposta = await gravar((contexto) =>
            autorizar(contexto, sessao, id, dados, fonteDeOcorrencias),
          );
          return Response.json(resposta, { headers });
        }

        if (!consulta) {
          const resposta = await gravar((contexto) => retirar(contexto, sessao, id));
          return Response.json(resposta, { headers });
        }
        const atual = await fontes.banco.lerComoPessoa(sessao.titular, async (banco) => {
          await contaComAceite(fontes, banco, sessao.titular);
          const publicacao = await lerPublicacao(banco, sessao, id);
          return estadoAtual(banco, sessao.titular, publicacao);
        });
        return Response.json(atual, { headers });
      } catch (erro) {
        const falha =
          erro instanceof FalhaDePublicacao
            ? erro
            : erro instanceof Recusa
              ? new FalhaDePublicacao(erro.status, erro.codigo)
              : new FalhaDePublicacao(503, "indisponivel");
        if (!(erro instanceof FalhaDePublicacao || erro instanceof Recusa)) {
          nota.falha = descreverFalha(erro);
        }
        nota.codigo = falha.code;
        return Response.json(
          {
            code: falha.code,
            requestId: nota.request_id,
            ...(falha.revisaoAtual !== undefined && { currentRevision: falha.revisaoAtual }),
            ...(falha.code === "drive_indisponivel" && {
              message: "Libere espaço na pasta Reuniões no Drive e tente enviar novamente.",
            }),
          },
          {
            status: falha.status,
            headers: { ...headers, ...(falha.status === 429 && { "Retry-After": "60" }) },
          },
        );
      } finally {
        nota.duracao_ms = Math.round(performance.now() - inicio);
        fontes.registrar(nota);
      }
    },
  };
}

const publicacoesNaCopia = parteDaContaPorId(
  "publicacoes",
  ({ banco, titular }) =>
    banco
      .selectFrom("meeting_publications")
      .select([
        "id",
        "session_id",
        "client_id",
        "mode",
        "notice_version",
        "authorized_at",
        "version",
        "document_id",
        "rule_id",
        "rule_version",
        "device_id",
        "take_over",
        "after_withdrawal",
        "withdrawn_at",
      ])
      .where("owner_id", "=", titular),
  "id",
  {
    leitura: {
      titulo: "Publicações de reuniões",
      arquivo: "publicacoes-de-reunioes",
      campos: {
        session_id: { rotulo: "Identificador da sessão" },
        client_id: { rotulo: "Cliente autorizado" },
        mode: {
          rotulo: "Modo de autorização",
          codigos: ["manual", "calendar"],
          valores: { manual: "Manual", calendar: "Calendário" },
        },
        notice_version: { rotulo: "Versão do aviso" },
        authorized_at: { rotulo: "Autorizada em", formato: "instante" },
        version: { rotulo: "Revisão" },
        document_id: { rotulo: "Identificador da transcrição no Drive" },
        rule_id: { rotulo: "Regra de calendário" },
        rule_version: { rotulo: "Versão da regra" },
        device_id: { rotulo: "Instalação que pediu" },
        take_over: { rotulo: "Troca de instalação confirmada" },
        after_withdrawal: { rotulo: "Enviada de novo depois de retirada" },
        withdrawn_at: { rotulo: "Retirada em", formato: "instante" },
      },
    },
  },
);

const retiradasNaCopia = parteDaContaPorId(
  "retiradas",
  ({ banco, titular }) =>
    banco
      .selectFrom("meeting_withdrawals")
      .select(["session_id as id", "withdrawn_at", "recorded_at"])
      .where("owner_id", "=", titular),
  "session_id",
  {
    leitura: {
      titulo: "Reuniões retiradas",
      arquivo: "reunioes-retiradas",
      campos: {
        id: { rotulo: "Identificador da sessão" },
        withdrawn_at: { rotulo: "Retirada em", formato: "instante" },
        recorded_at: { rotulo: "Cópia do marcador guardada em", formato: "instante" },
      },
    },
  },
);

const regrasNaCopia = parteDaContaPorId(
  "regras_de_transcricao_por_calendario",
  ({ banco, titular }) =>
    banco
      .selectFrom("meeting_calendar_rules")
      .select(["id", "calendar_id", "enabled", "version", "changed_at"])
      .where("owner_id", "=", titular),
  "id",
  {
    leitura: {
      titulo: "Regras de transcrição por calendário",
      arquivo: "regras-de-transcricao-por-calendario",
      campos: {
        calendar_id: { rotulo: "Identificador do calendário" },
        enabled: { rotulo: "Envio autorizado" },
        changed_at: { rotulo: "Última alteração", formato: "instante" },
      },
    },
  },
);

const vinculosNaCopia = parteDaContaPorId(
  "vinculos_de_reunioes",
  ({ banco, titular }) =>
    banco
      .selectFrom("meeting_event_links")
      .select([
        "document_id as id",
        "calendar_id",
        "occurrence_key",
        "occurrence_version",
        "starts_at",
        "ends_at",
        "version",
        "changed_at",
      ])
      .where("owner_id", "=", titular),
  "document_id",
  {
    leitura: {
      titulo: "Vínculos de reuniões",
      arquivo: "vinculos-de-reunioes",
      campos: {
        calendar_id: { rotulo: "Identificador do calendário" },
        occurrence_key: { rotulo: "Referência da ocorrência" },
        occurrence_version: { rotulo: "Versão da ocorrência" },
        starts_at: { rotulo: "Início", formato: "instante" },
        ends_at: { rotulo: "Fim", formato: "instante" },
        changed_at: { rotulo: "Última alteração", formato: "instante" },
      },
    },
  },
);

const derivadosNaCopia = parteDaContaPorId(
  "derivados-de-transcricoes",
  ({ banco, titular }) =>
    banco
      .selectFrom("meeting_derivatives")
      .select([
        "id",
        "version",
        "transcript_id",
        "source_revision",
        "kind",
        "content",
        "created_at",
      ])
      .where("owner_id", "=", titular),
  "id",
  {
    leitura: {
      titulo: "Derivados de transcrições",
      arquivo: "derivados-de-transcricoes",
      campos: {
        transcript_id: { rotulo: "Identificador da transcrição" },
        source_revision: { rotulo: "Revisão da transcrição" },
        kind: { rotulo: "Tipo" },
        content: { rotulo: "Conteúdo" },
        created_at: { rotulo: "Criado em", formato: "instante" },
      },
    },
  },
);

const sugestoesDecididasNaCopia = parteDaContaPorId(
  "sugestoes-decididas",
  ({ banco, titular }) =>
    banco
      .selectFrom("meeting_suggestion_decisions")
      .select([
        "id",
        "version",
        "transcript_id",
        "utterance_id",
        "utterance_print",
        "title_print",
        "ordinal",
        "status",
        "source_revision",
        "task_version",
        "changed_at",
        "changed_channel",
      ])
      .where("owner_id", "=", titular),
  "id",
  {
    leitura: {
      titulo: "Sugestões de tarefa que você decidiu",
      arquivo: "sugestoes-decididas",
      // Controle do casamento entre revisões: vai no dado, não na página de leitura.
      omitir: [
        "utterance_print",
        "title_print",
        "ordinal",
        "source_revision",
        "task_version",
        "changed_channel",
      ],
      campos: {
        transcript_id: { rotulo: "Identificador da transcrição" },
        utterance_id: { rotulo: "Identificador da fala" },
        status: { rotulo: "Decisão" },
        changed_at: { rotulo: "Decidido em", formato: "instante" },
      },
    },
  },
);

const origemDaReuniao: Consulta<{ id: string }, unknown> = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "arquivos:ler",
  entrada: pedidoDeOrigemDaTarefa,
  carregar: (contexto, { id }) => consultarOrigemDaTarefa(contexto, identificador(id)),
  montar: (dados) => dados,
};

/** A cópia do marcador fora do banco: só identificadores. O registro de exclusões a implementa. */
export interface RegistroDeRetiradas {
  registrar(
    exclusao: { kind: "meeting"; owner_id: string; session_id: string; document_id: string },
    quando: string,
  ): Promise<void>;
}

/** O documento da anotação quando nada tinha sido recebido. */
const SEM_DOCUMENTO = "00000000-0000-0000-0000-000000000000";

interface Retirada {
  titular: Id;
  marca: string;
  quando: Date;
  anotada: boolean;
}

/**
 * A migração marcou o que já tinha sido apagado sem pedir a anotação fora do banco. A limpeza, que
 * passa por cada conta, pede o que falta: marcador sem anotação e sem trabalho à espera.
 */
async function agendarAnotacoesPendentes(contexto: Contexto) {
  const { rows } = await sql<{ session_id: Id }>`
    SELECT m.session_id FROM meeting_withdrawals m
    WHERE m.owner_id = ${contexto.titular} AND m.recorded_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM jobs j WHERE j.owner_id = m.owner_id AND j.kind = 'reunioes'
        AND j.entity_type = 'retirada' AND j.entity_id = m.session_id
        AND j.status IN ('pending', 'running'))
  `.execute(contexto.banco);
  for (const { session_id } of rows) {
    await agendar(contexto, {
      id: randomUUID() as Id,
      modulo: "reunioes",
      tipo: "retirada",
      entidade: session_id,
    });
  }
}

function trabalhoDeReunioes(registro: RegistroDeRetiradas | undefined): Trabalho<Retirada | null> {
  return {
    async preparar(alvo, ler) {
      if (alvo.tipo !== "retirada") return null;
      const lida = await ler(async ({ banco, titular }) => {
        const {
          rows: [marcador],
        } = await sql<{ marca: string; withdrawn_at: Date; recorded_at: Date | null }>`
          SELECT withdrawn_at::text AS marca, withdrawn_at, recorded_at FROM meeting_withdrawals
          WHERE owner_id = ${titular} AND session_id = ${alvo.id}
        `.execute(banco);
        const { rows } = await sql<{ document_id: string }>`
          SELECT DISTINCT document_id FROM meeting_publications
          WHERE owner_id = ${titular} AND session_id = ${alvo.id}
            AND withdrawn_at IS NOT NULL AND document_id IS NOT NULL
        `.execute(banco);
        return marcador && { titular, marcador, documentos: rows.map((r) => r.document_id) };
      });
      if (!lida) return null;
      const { titular, marcador, documentos } = lida;
      let anotada = marcador.recorded_at !== null;
      if (!anotada && registro) {
        try {
          for (const documento of documentos.length ? documentos : [SEM_DOCUMENTO]) {
            await registro.registrar(
              { kind: "meeting", owner_id: titular, session_id: alvo.id, document_id: documento },
              marcador.withdrawn_at.toISOString(),
            );
          }
          anotada = true;
        } catch {
          // Sem o registro, o trabalho volta: a retirada no banco já vale.
        }
      }
      return {
        titular,
        marca: marcador.marca,
        quando: marcador.withdrawn_at,
        anotada,
      };
    },
    async gravar(contexto, alvo, _acoes, retirada) {
      const { banco, titular, agora } = contexto;
      const depois = (milissegundos: number) =>
        instante(new Date(Date.parse(agora) + milissegundos).toISOString());
      const voltar = (tipo: string, espera: number) =>
        agendar(contexto, {
          id: randomUUID() as Id,
          modulo: "reunioes",
          tipo,
          entidade: alvo.id,
          para: depois(espera),
        });
      if (alvo.tipo === "transcricao" || alvo.tipo === "itemDoDrive") {
        await travarContadorDeMudancas(contexto);
        await indexarTranscricao(contexto, alvo.id);
        return;
      }
      if (!retirada) return;
      if (!retirada.anotada) {
        await voltar("retirada", 60 * 60 * 1000);
        return;
      }
      await sql`
        UPDATE meeting_withdrawals SET recorded_at = coalesce(recorded_at, ${agora})
        WHERE owner_id = ${titular} AND session_id = ${alvo.id}
          AND withdrawn_at::text = ${retirada.marca}
      `.execute(banco);
    },
  };
}

const transcricaoDaOcorrencia: Consulta<{ calendario: string; ocorrencia: string }, unknown> = {
  entradaNoCorpo: true,
  soNoAplicativo: true,
  capacidadeDoAplicativo: "arquivos:ler",
  entrada: pedidoDeTranscricaoDaOcorrencia,
  async carregar({ banco, titular }, { calendario, ocorrencia }) {
    const { rows } = await sql<{ document_id: string; started_at: string | null }>`
      SELECT l.document_id, t.content->>'startedAt' AS started_at FROM meeting_event_links l
      JOIN drive_transcripts t ON t.owner_id=l.owner_id AND t.id=l.document_id
      JOIN drive_entries e ON e.owner_id=t.owner_id AND e.id=t.id
      WHERE l.owner_id=${titular} AND l.calendar_id=${calendario}
        AND l.occurrence_key=${ocorrencia} AND e.trash_id IS NULL
      ORDER BY (t.content->>'startedAt')::timestamptz DESC NULLS LAST, e.modified_at DESC, l.document_id DESC LIMIT 1`.execute(
      banco,
    );
    const achada = rows[0];
    if (!achada) return { document_id: null };
    // O início acompanha o documento: quem pergunta por várias contas precisa escolher.
    const { document_id, started_at } = achada;
    return { document_id, started_at: started_at && new Date(started_at).toISOString() };
  },
  montar: (dados) => dados,
};

const detalheDaTranscricao: Consulta<{ id: string }, unknown> = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "arquivos:ler",
  entrada: pedidoDeTranscricao,
  carregar: ({ banco, titular }, { id }) => cabecalhoDaTranscricao(banco, titular, id),
  montar: (dados) => dados,
};

const trechosDaTranscricao: Consulta<{ id: string; offset: number }, unknown> = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "arquivos:ler",
  entrada: pedidoDeTrechos,
  carregar: ({ banco, titular }, { id, offset }) =>
    trechosDaTranscricaoNoDrive(banco, titular, id, offset),
  montar: (dados) => dados,
};

export function criarReunioesNoServidor(
  prever?: PreverResumo,
  aoAlterarRegra?: AoAlterarRegra,
  fonte?: FonteDeOcorrenciasDeTranscricao,
  {
    registro,
  }: {
    /** Sem registro, a retirada vale no banco e a anotação fora dele fica pendente. */
    registro?: RegistroDeRetiradas;
  } = {},
) {
  const resumoDaReuniao: Consulta<{ id: string; estimate?: "1" | undefined }, unknown> = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "arquivos:ler",
    entrada: pedidoDeResumo,
    // A estimativa do custo lê em transação própria.
    sozinhaQuando: ({ estimate }) => estimate === "1",
    carregar: (contexto, { id, estimate }) =>
      consultarResumo(contexto, identificador(id), estimate === "1" ? prever : undefined),
    montar: (dados) => dados,
  };
  const sugestoesDaReuniao: Consulta<{ id: string; estimate?: "1" | undefined }, unknown> = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "arquivos:ler",
    entrada: pedidoDeResumo,
    // A estimativa do custo lê em transação própria.
    sozinhaQuando: ({ estimate }) => estimate === "1",
    carregar: (contexto, { id, estimate }) =>
      consultarSugestoes(contexto, identificador(id), estimate === "1" ? prever : undefined),
    montar: (dados) => dados,
  };
  return definirServidor({
    id: "reunioes",
    busca: {
      fontes: [falasNaBusca],
      recusados: [
        {
          tipo: "sugestaoDeTarefa",
          motivo: "Sugestões são derivadas da fala e só viram tarefas pesquisáveis após aceite.",
        },
      ],
    },
    // O título no índice precisa acompanhar também a renomeação do documento no Drive.
    acompanha: ["itemDoDrive"],
    trabalho: trabalhoDeReunioes(registro),
    // Não apaga nada por prazo: é o que passa por cada conta sem ninguém pedir.
    excluidos: { prazoEmDias: 0, apagarAnteriores: agendarAnotacoesPendentes },
    desativacao: {
      desativavel: true,
      para: {
        conexoes: ["Envio de transcrições pelo Timbro"],
        avisos: [],
        trabalhos: [
          "Preparo das transcrições recebidas",
          "Geração de resumos de reuniões",
          "Procura de tarefas nas reuniões",
        ],
      },
      pausar: SEM_PENDENCIAS,
      async retomar(contexto) {
        await retomarResumosDaReuniao(contexto);
        await reabrirCancelados(contexto, "reunioes");
        await sql`UPDATE jobs SET status='pending', attempts=0, finished_at=NULL, version=version+1,
          error_type=NULL, error_code=NULL WHERE owner_id=${contexto.titular}
          AND kind='assistente' AND entity_type IN ('resumo_reuniao', 'tarefas_reuniao',
            'tarefas_regra', 'regra_reuniao', 'regra_aplicar')
          AND status='canceled'
          AND error_code='modulo_desativado'`.execute(contexto.banco);
      },
      // Retirar não para quando o módulo é desativado.
      segue: async (_contexto, alvo) => alvo.tipo === "retirada",
    },
    vinculaveis: [reuniaoVinculavel],
    regras: [modeloDePromessas],
    inventario,
    rotulosDeCapacidade: {
      "transcricoes.publicar": "Publicar transcrições confirmadas",
      "transcricoes.consultar": "Consultar recibos de publicações",
      "transcricoes.ocorrencias": "Ver reuniões dos calendários autorizados",
      "transcricoes.retirar": "Retirar publicações autorizadas",
    },
    comandos: {
      encerrarConexaoDeTranscricao,
      ...comandosDeResumo(prever),
      ...comandosDeSugestoes(prever),
      ...comandosDeCalendario(aoAlterarRegra),
      ...comandosDeVinculo(fonte),
    },
    consultas: {
      conexoesDeTranscricao,
      detalheDaTranscricao,
      transcricaoDaOcorrencia,
      trechosDaTranscricao,
      resumoDaReuniao,
      sugestoesDaReuniao,
      origemDaReuniao,
      regrasDeTranscricao: consultaDeRegrasDeTranscricao(fonte),
      candidatosDeVinculoDeTranscricao: consultaDeCandidatos(fonte),
    },
    dadosDaConta: {
      partes: [
        publicacoesNaCopia,
        retiradasNaCopia,
        regrasNaCopia,
        vinculosNaCopia,
        derivadosNaCopia,
        sugestoesDecididasNaCopia,
      ],
      async exportar({ banco, titular }: Contexto) {
        const { rows } = await sql`
        SELECT id, session_id, client_id, mode, notice_version, authorized_at, version, document_id, rule_id, rule_version, device_id, take_over, after_withdrawal, withdrawn_at
        FROM meeting_publications WHERE owner_id = ${titular} ORDER BY id
      `.execute(banco);
        const retiradas = await sql`
        SELECT session_id, withdrawn_at, recorded_at
        FROM meeting_withdrawals WHERE owner_id = ${titular} ORDER BY session_id
      `.execute(banco);
        const regras =
          await sql`SELECT id, calendar_id, enabled, version, changed_at FROM meeting_calendar_rules WHERE owner_id = ${titular} ORDER BY id`.execute(
            banco,
          );
        const vinculos =
          await sql`SELECT document_id, calendar_id, occurrence_key, occurrence_version, starts_at, ends_at, version, changed_at FROM meeting_event_links WHERE owner_id = ${titular} ORDER BY document_id`.execute(
            banco,
          );
        const derivados =
          await sql`SELECT id, transcript_id, source_revision, kind, content, created_at, version FROM meeting_derivatives WHERE owner_id = ${titular} ORDER BY id`.execute(
            banco,
          );
        const decisoes =
          await sql`SELECT id, version, transcript_id, utterance_id, utterance_print, title_print, ordinal, status, source_revision, task_version, changed_at, changed_channel FROM meeting_suggestion_decisions WHERE owner_id = ${titular} ORDER BY id`.execute(
            banco,
          );
        return {
          publications: rows,
          withdrawals: retiradas.rows,
          regras: regras.rows,
          vinculos: vinculos.rows,
          derivatives: derivados.rows,
          decisoes: decisoes.rows,
        };
      },
      async excluirDoTitular({ banco, titular }: Contexto) {
        await sql`DELETE FROM meeting_search_entries WHERE owner_id = ${titular}`.execute(banco);
        await sql`DELETE FROM meeting_derivatives WHERE owner_id = ${titular}`.execute(banco);
        await sql`DELETE FROM meeting_suggestion_decisions WHERE owner_id = ${titular}`.execute(
          banco,
        );
        await sql`DELETE FROM meeting_suggestion_state WHERE owner_id = ${titular}`.execute(banco);
        await sql`DELETE FROM meeting_summary_state WHERE owner_id = ${titular}`.execute(banco);
        await sql`DELETE FROM meeting_event_links WHERE owner_id = ${titular}`.execute(banco);
        await sql`DELETE FROM meeting_delivery_keys WHERE owner_id = ${titular}`.execute(banco);
        await sql`DELETE FROM meeting_publications WHERE owner_id = ${titular}`.execute(banco);
        await sql`DELETE FROM meeting_withdrawals WHERE owner_id = ${titular}`.execute(banco);
        await sql`DELETE FROM meeting_occurrence_refs WHERE owner_id = ${titular}`.execute(banco);
        await sql`DELETE FROM meeting_calendar_rules WHERE owner_id = ${titular}`.execute(banco);
      },
    },
  });
}

export const reunioesNoServidor = criarReunioesNoServidor();

export { comFalhasProgramadas, type FalhaSimulada } from "./lib/simulacao.ts";
export {
  criarPortasDePromessas,
  gravarSugestoes,
  type Promessa,
  TRABALHO_DA_PROCURA_POR_REGRA,
  TRABALHO_DAS_SUGESTOES,
} from "./lib/sugestoes.ts";
