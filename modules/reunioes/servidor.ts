import { createHmac, timingSafeEqual } from "node:crypto";
import { setTimeout as esperar } from "node:timers/promises";
import {
  cabecalhoDaTranscricao,
  existeTranscricaoNoDrive,
  registrarTranscricaoNoDrive,
  travarDrive,
  trechosDaTranscricaoNoDrive,
} from "@app/arquivos/servidor";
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
import { reuniaoVinculavel } from "./lib/vinculavel.ts";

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
}

type TitularDaPublicacao = Pick<Sessao, "titular" | "cliente">;

async function lerPublicacao(banco: Transacao, sessao: TitularDaPublicacao, id: string) {
  const {
    rows: [publicacao],
  } = await sql<Publicacao>`
    SELECT id, session_id, notice_version, document_id, version, digest
    FROM meeting_publications
    WHERE owner_id = ${sessao.titular} AND client_id = ${sessao.cliente} AND id = ${id}
  `.execute(banco);
  if (!publicacao) throw new Recusa("nao_encontrado");
  return publicacao;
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
  const { numAffectedRows } = await sql`
    INSERT INTO meeting_publications (owner_id, id, session_id, client_id, mode, notice_version, authorized_at)
    VALUES (${sessao.titular}, ${id}, ${dados.sessionId}, ${sessao.cliente}, ${dados.mode}, ${dados.noticeVersion}, ${agora})
    ON CONFLICT DO NOTHING
  `.execute(banco);
  if (!numAffectedRows) {
    const {
      rows: [emOutraPublicacao],
    } = await sql<{ id: string }>`
      SELECT id FROM meeting_publications
      WHERE owner_id = ${sessao.titular} AND client_id = ${sessao.cliente} AND session_id = ${dados.sessionId}
    `.execute(banco);
    if (emOutraPublicacao && emOutraPublicacao.id !== id) {
      throw new FalhaDePublicacao(409, "sessao_ja_autorizada");
    }
  }
  const atual = await lerPublicacao(banco, sessao, id);
  if (atual.session_id !== dados.sessionId || atual.notice_version !== dados.noticeVersion) {
    throw new FalhaDePublicacao(409, "autorizacao_diferente");
  }
  return estadoAtual(banco, sessao.titular, atual);
}

async function publicar(
  contexto: Contexto,
  sessao: TitularDaPublicacao,
  dados: Transcricao,
  chave: string,
  fontes: Pick<FontesDaApi, "chave" | "ids">,
) {
  const { banco, titular, agora } = contexto;
  const atual = await lerPublicacao(banco, sessao, dados.publicationId);
  if (atual.session_id !== dados.sessionId) throw new Recusa("nao_encontrado");
  if (dados.revision !== 1) throw new FalhaDePublicacao(409, "revisao_indisponivel");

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
  if (
    (repeticao && repeticao.publication_id !== dados.publicationId) ||
    (atual.digest && !timingSafeEqual(atual.digest, digest))
  ) {
    throw new FalhaDePublicacao(409, "conteudo_diferente");
  }

  let documento = atual.document_id;
  if (documento) {
    if (!(await existeTranscricaoNoDrive(banco, titular, documento))) {
      throw new FalhaDePublicacao(410, "publicacao_retirada");
    }
  } else {
    const id = fontes.ids.novo();
    const registrado = await registrarTranscricaoNoDrive(contexto, {
      id,
      pasta: fontes.ids.novo(),
      mes: dados.startedAt.slice(0, 7),
      titulo: dados.title,
      json,
      bytes: Buffer.byteLength(json, "utf8"),
    });
    if (!registrado) throw new FalhaDePublicacao(409, "drive_indisponivel");
    documento = id;
    await sql`
      UPDATE meeting_publications SET document_id = ${documento}, digest = ${digest}
      WHERE owner_id = ${titular} AND id = ${atual.id} AND client_id = ${sessao.cliente}
    `.execute(banco);
    // A fila só toma o trabalho quando o módulo de indexação estiver instalado.
    await agendar(contexto, {
      id: fontes.ids.novo(),
      modulo: "reunioes",
      tipo: "transcricao",
      entidade: id,
    });
  }
  if (!repeticao) {
    await sql`
      INSERT INTO meeting_delivery_keys (owner_id, client_id, id, publication_id, received_at)
      VALUES (${titular}, ${sessao.cliente}, ${chave}, ${atual.id}, ${agora})
    `.execute(banco);
  }
  return estado({ ...atual, document_id: documento });
}

export function criarApiDoTimbro(
  fontes: FontesDaApi,
  { recebimentoAtivo = true }: { recebimentoAtivo?: boolean } = {},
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
            publicar(contexto, sessao, dados, chave.data, fontes),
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
        document_id: { rotulo: "Identificador da transcrição no Drive" },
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

export const reunioesNoServidor = definirServidor({
  id: "reunioes",
  desativacao: {
    desativavel: true,
    para: {
      conexoes: ["Envio de transcrições pelo Timbro"],
      avisos: [],
      trabalhos: ["Preparo das transcrições recebidas"],
    },
    pausar: SEM_PENDENCIAS,
    retomar: (contexto) => reabrirCancelados(contexto, "reunioes"),
  },
  vinculaveis: [reuniaoVinculavel],
  inventario,
  rotulosDeCapacidade: {
    "transcricoes.publicar": "Publicar transcrições confirmadas",
    "transcricoes.consultar": "Consultar recibos de publicações",
    "transcricoes.retirar": "Retirar publicações autorizadas",
  },
  comandos: { encerrarConexaoDeTranscricao },
  consultas: { conexoesDeTranscricao, detalheDaTranscricao, trechosDaTranscricao },
  dadosDaConta: {
    partes: [publicacoesNaCopia],
    async exportar({ banco, titular }: Contexto) {
      const { rows } = await sql`
        SELECT id, session_id, client_id, mode, notice_version, authorized_at, version, document_id
        FROM meeting_publications WHERE owner_id = ${titular} ORDER BY id
      `.execute(banco);
      return { publications: rows };
    },
    async excluirDoTitular({ banco, titular }: Contexto) {
      await sql`DELETE FROM meeting_delivery_keys WHERE owner_id = ${titular}`.execute(banco);
      await sql`DELETE FROM meeting_publications WHERE owner_id = ${titular}`.execute(banco);
    },
  },
});

export { comFalhasProgramadas, type FalhaSimulada } from "./lib/simulacao.ts";
