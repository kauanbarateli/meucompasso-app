import { createHmac, timingSafeEqual } from "node:crypto";
import { setTimeout as esperar } from "node:timers/promises";
import {
  cabecalhoDaTranscricao,
  existeTranscricaoNoDrive,
  falasDaTranscricaoNoDrive,
  registrarTranscricaoNoDrive,
  revisarTranscricaoNoDrive,
  travarDrive,
  trechosDaTranscricaoNoDrive,
} from "@app/arquivos/servidor";
import { type Id, identificador } from "@app/base/identificadores";
import {
  contaComAceite,
  type Diagnostico,
  descreverFalha,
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
  type Transacao,
  travarContadorDeMudancas,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  type AutorizacaoManual,
  idDaPublicacao,
  pedidoDeTranscricao,
  pedidoDeTrechos,
  type Transcricao,
  validarAutorizacao,
  validarTranscricao,
} from "./contrato.ts";
import { conexoesDeTranscricao, encerrarConexaoDeTranscricao } from "./lib/dispositivos.ts";
import { inventario } from "./lib/inventario.ts";
import { FalhaDePublicacao, lerPedido } from "./lib/pedido.ts";
import { comandosDeResumo, consultarResumo, type PreverResumo } from "./lib/resumo.ts";
import { reuniaoVinculavel } from "./lib/vinculavel.ts";

/** TB03 chama esta porta na transação da revisão ou da retirada, sob a trava do titular. */
export async function apagarDerivadosDaTranscricao(
  contexto: Contexto,
  transcricao: string,
  novaRevisao: number,
): Promise<void> {
  if (!Number.isSafeInteger(novaRevisao) || novaRevisao < 1)
    throw new RangeError("Revisão inválida.");
  await travarContadorDeMudancas(contexto);
  await sql`DELETE FROM meeting_derivatives
    WHERE owner_id = ${contexto.titular} AND transcript_id = ${transcricao}`.execute(
    contexto.banco,
  );
  await sql`UPDATE meeting_summary_state SET status = 'desatualizado', source_revision = ${novaRevisao},
      request_id = NULL, estimated_cents = NULL, version = version + 1, changed_at = ${contexto.agora}, changed_channel = 'trabalho'
    WHERE owner_id = ${contexto.titular} AND id = ${transcricao}`.execute(contexto.banco);
}

export const CAPACIDADE_DE_PUBLICACAO = "transcricoes.publicar";

const PUBLICACOES = "/api/v1/timbro/publications";
const TRANSCRICOES = "/api/v1/timbro/transcripts";
const CONTA_LIGADA = "/api/v1/timbro/account";
export const CAMINHOS_DO_TIMBRO = [PUBLICACOES, TRANSCRICOES, CONTA_LIGADA] as const;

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
  device_id: string | null;
  take_over: boolean;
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
    SELECT id, session_id, notice_version, document_id, version, digest, device_id, take_over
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

/** A atual é a maior revisão recebida da sessão, por qualquer instalação do mesmo titular. */
async function revisaoRecebida(banco: Transacao, titular: Sessao["titular"], sessao: string) {
  const {
    rows: [atual],
  } = await sql<Recebida>`
    SELECT version, document_id, device_id FROM meeting_publications
    WHERE owner_id = ${titular} AND session_id = ${sessao} AND document_id IS NOT NULL
    ORDER BY version DESC LIMIT 1
  `.execute(banco);
  return atual;
}

/** A ordem do contrato: retirada, revisão antiga, salto e, só então, o emissor. */
async function conferirSequencia(
  banco: Transacao,
  sessao: TitularDaPublicacao,
  atual: Recebida | undefined,
  { revisao, troca }: { revisao: number; troca: boolean },
) {
  if (atual && !(await existeTranscricaoNoDrive(banco, sessao.titular, atual.document_id))) {
    throw new FalhaDePublicacao(410, "publicacao_retirada");
  }
  const corrente = atual?.version ?? 0;
  if (revisao <= corrente) throw new FalhaDePublicacao(409, "revisao_antiga", corrente);
  if (revisao > corrente + 1) throw new FalhaDePublicacao(409, "revisao_indisponivel");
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

async function estadoAtual(banco: Transacao, titular: Sessao["titular"], publicacao: Publicacao) {
  if (
    publicacao.document_id &&
    !(await existeTranscricaoNoDrive(banco, titular, publicacao.document_id))
  ) {
    return {
      publicationId: publicacao.id,
      sessionId: publicacao.session_id,
      status: "revoked",
    };
  }
  return estado(publicacao);
}

async function autorizar(
  { banco, agora }: Contexto,
  sessao: TitularDaPublicacao,
  id: string,
  dados: AutorizacaoManual,
) {
  const pedida = { revisao: dados.revision ?? 1, troca: dados.takeOver ?? false };
  if (!(await buscarPublicacao(banco, sessao, id))) {
    const atual = await revisaoRecebida(banco, sessao.titular, dados.sessionId);
    await conferirSequencia(banco, sessao, atual, pedida);
    await sql`
      INSERT INTO meeting_publications
        (owner_id, id, session_id, client_id, mode, notice_version, authorized_at, version, device_id, take_over)
      VALUES (${sessao.titular}, ${id}, ${dados.sessionId}, ${sessao.cliente}, ${dados.mode},
        ${dados.noticeVersion}, ${agora}, ${pedida.revisao}, ${instalacaoDe(sessao)}, ${pedida.troca})
      ON CONFLICT (owner_id, id) DO NOTHING
    `.execute(banco);
  }
  // Repetir a mesma autorização vale mesmo depois de revisão mais nova: ela não grava texto.
  const publicacao = await lerPublicacao(banco, sessao, id);
  if (
    publicacao.session_id !== dados.sessionId ||
    publicacao.notice_version !== dados.noticeVersion ||
    publicacao.version !== pedida.revisao ||
    publicacao.take_over !== pedida.troca ||
    !daMesmaInstalacao(publicacao, sessao)
  ) {
    throw new FalhaDePublicacao(409, "autorizacao_diferente");
  }
  return estadoAtual(banco, sessao.titular, publicacao);
}

/** O que muda quando uma revisão substitui a anterior. */
export interface Substituicao {
  transcricao: string;
  revisao: number;
  /** As falas que a anterior tinha e esta não tem: quem apontava para uma delas avisa que sumiu. */
  falasQueSumiram: readonly string[];
}

export type DescarteDeDerivados = (contexto: Contexto, substituicao: Substituicao) => Promise<void>;

/**
 * O único ponto em que o derivado do texto anterior perde a validade, na transação que o
 * substitui. A base ainda não guarda derivado: o MC24-02 entra aqui (ADR 0108).
 */
const semDerivados: DescarteDeDerivados = async () => {};

async function revisarDocumento(
  contexto: Contexto,
  documento: Id,
  dados: Transcricao,
  json: string,
  descartarDerivados: DescarteDeDerivados,
) {
  const { banco, titular } = contexto;
  const anteriores = await falasDaTranscricaoNoDrive(banco, titular, documento);
  const revisado = await revisarTranscricaoNoDrive(contexto, {
    id: documento,
    revisao: dados.revision,
    json,
    bytes: Buffer.byteLength(json, "utf8"),
  });
  if (!revisado) throw new FalhaDePublicacao(410, "publicacao_retirada");
  const novas = new Set<string>(dados.utterances.map((fala) => fala.id));
  await descartarDerivados(contexto, {
    transcricao: documento,
    revisao: dados.revision,
    falasQueSumiram: anteriores.filter((fala) => !novas.has(fala)),
  });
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
  if (rows.length) return;
  // A fila só toma o trabalho quando o módulo de indexação estiver instalado.
  await agendar(contexto, { id, modulo: "reunioes", tipo: "transcricao", entidade: documento });
}

async function publicar(
  contexto: Contexto,
  sessao: TitularDaPublicacao,
  dados: Transcricao,
  chave: string,
  fontes: Pick<FontesDaApi, "chave" | "ids">,
  descartarDerivados: DescarteDeDerivados,
) {
  const { banco, titular, agora } = contexto;
  const atual = await lerPublicacao(banco, sessao, dados.publicationId);
  if (atual.session_id !== dados.sessionId || !daMesmaInstalacao(atual, sessao)) {
    throw new Recusa("nao_encontrado");
  }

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
      throw new FalhaDePublicacao(410, "publicacao_retirada");
    }
    return estado(atual);
  }

  const anterior = await revisaoRecebida(banco, titular, dados.sessionId);
  await conferirSequencia(banco, sessao, anterior, {
    revisao: dados.revision,
    troca: atual.take_over,
  });
  // O texto é o da revisão que a pessoa autorizou.
  if (dados.revision !== atual.version) {
    throw new FalhaDePublicacao(409, "revisao_indisponivel");
  }

  const documento = anterior
    ? await revisarDocumento(contexto, anterior.document_id, dados, json, descartarDerivados)
    : await criarDocumento(contexto, dados, json, fontes.ids);
  await sql`
    UPDATE meeting_publications SET document_id = ${documento}, digest = ${digest}
    WHERE owner_id = ${titular} AND id = ${atual.id} AND client_id = ${sessao.cliente}
  `.execute(banco);
  await agendarPreparo(contexto, documento, fontes.ids.novo());
  await sql`
    INSERT INTO meeting_delivery_keys (owner_id, client_id, id, publication_id, received_at)
    VALUES (${titular}, ${sessao.cliente}, ${chave}, ${atual.id}, ${agora})
  `.execute(banco);
  return estado({ ...atual, document_id: documento });
}

export function criarApiDoTimbro(
  fontes: FontesDaApi,
  {
    recebimentoAtivo = true,
    descartarDerivados = semDerivados,
  }: { recebimentoAtivo?: boolean; descartarDerivados?: DescarteDeDerivados } = {},
) {
  return {
    async tratar(pedido: Request): Promise<Response> {
      const inicio = performance.now();
      const consulta = pedido.method === "GET";
      const nota: Diagnostico & { revisao?: number } = {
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
        if (
          sessao.canal !== "timbro" ||
          sessao.capacidades === "todas" ||
          !sessao.capacidades.has(CAPACIDADE_DE_PUBLICACAO)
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
        const caminho = new URL(pedido.url).pathname;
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
                  CAPACIDADE_DE_PUBLICACAO,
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
            publicar(contexto, sessao, dados, chave.data, fontes, descartarDerivados),
          );
          return Response.json(resposta, { headers });
        }
        if (pedido.method === "PUT") {
          const entrada = validarAutorizacao(await ler());
          if (entrada.code !== undefined) {
            const status = entrada.code === "calendario_indisponivel" ? 403 : 422;
            throw new FalhaDePublicacao(status, entrada.code);
          }
          const dados = entrada.dados;
          const resposta = await gravar((contexto) => autorizar(contexto, sessao, id, dados));
          return Response.json(resposta, { headers });
        }

        const atual = await fontes.banco.lerComoPessoa(sessao.titular, async (banco) => {
          await contaComAceite(fontes, banco, sessao.titular);
          const publicacao = await lerPublicacao(banco, sessao, id);
          return estadoAtual(banco, sessao.titular, publicacao);
        });
        if (!consulta) throw new FalhaDePublicacao(501, "retirada_indisponivel");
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
          { status: falha.status, headers },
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
        "device_id",
        "take_over",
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
        mode: { rotulo: "Modo de autorização", codigos: ["manual"], valores: { manual: "Manual" } },
        notice_version: { rotulo: "Versão do aviso" },
        authorized_at: { rotulo: "Autorizada em", formato: "instante" },
        version: { rotulo: "Revisão" },
        document_id: { rotulo: "Identificador da transcrição no Drive" },
        device_id: { rotulo: "Instalação que pediu" },
        take_over: { rotulo: "Troca de instalação confirmada" },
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

export function criarReunioesNoServidor(prever?: PreverResumo) {
  const resumoDaReuniao: Consulta<{ id: string }, unknown> = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "arquivos:ler",
    entrada: pedidoDeTranscricao,
    carregar: (contexto, { id }) => consultarResumo(contexto, identificador(id), prever),
    montar: (dados) => dados,
  };
  return definirServidor({
    id: "reunioes",
    desativacao: {
      desativavel: true,
      para: {
        conexoes: ["Envio de transcrições pelo Timbro"],
        avisos: [],
        trabalhos: ["Preparo das transcrições recebidas", "Geração de resumos de reuniões"],
      },
      pausar: SEM_PENDENCIAS,
      async retomar(contexto) {
        await reabrirCancelados(contexto, "reunioes");
        await sql`UPDATE jobs SET status='pending', attempts=0, finished_at=NULL, version=version+1,
          error_type=NULL, error_code=NULL WHERE owner_id=${contexto.titular}
          AND kind='assistente' AND entity_type='resumo_reuniao' AND status='canceled'
          AND error_code='modulo_desativado'`.execute(contexto.banco);
      },
    },
    vinculaveis: [reuniaoVinculavel],
    inventario,
    rotulosDeCapacidade: {
      "transcricoes.publicar": "Publicar transcrições confirmadas",
      "transcricoes.consultar": "Consultar recibos de publicações",
      "transcricoes.retirar": "Retirar publicações autorizadas",
    },
    comandos: { encerrarConexaoDeTranscricao, ...comandosDeResumo(prever) },
    consultas: {
      conexoesDeTranscricao,
      detalheDaTranscricao,
      trechosDaTranscricao,
      resumoDaReuniao,
    },
    dadosDaConta: {
      partes: [publicacoesNaCopia, derivadosNaCopia],
      async exportar({ banco, titular }: Contexto) {
        const { rows } = await sql`
        SELECT id, session_id, client_id, mode, notice_version, authorized_at, version, document_id,
          device_id, take_over
        FROM meeting_publications WHERE owner_id = ${titular} ORDER BY id
      `.execute(banco);
        const derivados = await sql`
        SELECT id, transcript_id, source_revision, kind, content, created_at, version
        FROM meeting_derivatives WHERE owner_id = ${titular} ORDER BY id
      `.execute(banco);
        return { publications: rows, derivatives: derivados.rows };
      },
      async excluirDoTitular({ banco, titular }: Contexto) {
        await sql`DELETE FROM meeting_derivatives WHERE owner_id = ${titular}`.execute(banco);
        await sql`DELETE FROM meeting_summary_state WHERE owner_id = ${titular}`.execute(banco);
        await sql`DELETE FROM meeting_delivery_keys WHERE owner_id = ${titular}`.execute(banco);
        await sql`DELETE FROM meeting_publications WHERE owner_id = ${titular}`.execute(banco);
      },
    },
  });
}
export const reunioesNoServidor = criarReunioesNoServidor();

export { comFalhasProgramadas, type FalhaSimulada } from "./lib/simulacao.ts";
