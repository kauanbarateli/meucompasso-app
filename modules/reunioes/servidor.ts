import { contaComAceite, type Diagnostico, type FontesDaApi, Recusa } from "@app/servidor/api";
import type { Sessao } from "@app/servidor/identidade";
import { type Contexto, definirServidor, type Transacao } from "@app/servidor/modulo";
import { sql } from "kysely";
import { type AutorizacaoManual, idDaPublicacao, validarAutorizacao } from "./contrato.ts";
import { inventario } from "./lib/inventario.ts";
import { FalhaDePublicacao, lerPedido } from "./lib/pedido.ts";

export const CAPACIDADE_DE_PUBLICACAO = "transcricoes.publicar";

interface Publicacao {
  id: string;
  session_id: string;
  notice_version: string;
  document_id: string | null;
  version: number;
}

type TitularDaPublicacao = Pick<Sessao, "titular" | "cliente">;

async function lerPublicacao(banco: Transacao, sessao: TitularDaPublicacao, id: string) {
  const {
    rows: [publicacao],
  } = await sql<Publicacao>`
    SELECT id, session_id, notice_version, document_id, version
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

async function autorizar(
  { banco, agora }: Contexto,
  sessao: TitularDaPublicacao,
  id: string,
  dados: AutorizacaoManual,
) {
  const { numAffectedRows } = await sql`
    INSERT INTO meeting_publications (owner_id, id, session_id, client_id, notice_version, authorized_at)
    VALUES (${sessao.titular}, ${id}, ${dados.sessionId}, ${sessao.cliente}, ${dados.noticeVersion}, ${agora})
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
  return estado(atual);
}

export function criarApiDoTimbro(fontes: FontesDaApi) {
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
        const caminho = new URL(pedido.url).pathname;
        const id = /^\/api\/v1\/timbro\/publications\/([^/]+)$/.exec(caminho)?.[1];
        if (!id || !["GET", "PUT", "DELETE"].includes(pedido.method)) {
          throw new Recusa("nao_encontrado");
        }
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
          throw new Recusa("sem_permissao");
        }
        if (!idDaPublicacao.safeParse(id).success) {
          throw new FalhaDePublicacao(400, "mensagem_invalida");
        }
        if (pedido.method === "PUT") {
          const entrada = validarAutorizacao(
            await lerPedido(pedido, (bytes) => {
              nota.contagem = bytes;
            }),
          );
          if (!("dados" in entrada) || !entrada.dados) {
            const status = entrada.code === "calendario_indisponivel" ? 403 : 422;
            throw new FalhaDePublicacao(status, entrada.code);
          }
          const dados = entrada.dados;
          const resposta = await fontes.banco.comoPessoa(sessao.titular, async (banco) => {
            const conta = await contaComAceite(fontes, banco, sessao.titular);
            return autorizar(
              { banco, titular: sessao.titular, agora: fontes.relogio.agora(), fuso: conta.fuso },
              sessao,
              id,
              dados,
            );
          });
          return Response.json(resposta, { headers });
        }

        const atual = await fontes.banco.lerComoPessoa(sessao.titular, async (banco) => {
          await contaComAceite(fontes, banco, sessao.titular);
          return lerPublicacao(banco, sessao, id);
        });
        if (!consulta) throw new FalhaDePublicacao(501, "retirada_indisponivel");
        return Response.json(estado(atual), { headers });
      } catch (erro) {
        const falha =
          erro instanceof FalhaDePublicacao
            ? erro
            : erro instanceof Recusa
              ? new FalhaDePublicacao(erro.status, erro.codigo)
              : new FalhaDePublicacao(503, "indisponivel");
        nota.codigo = falha.code;
        return Response.json(
          { code: falha.code, requestId: nota.request_id },
          { status: falha.status, headers },
        );
      } finally {
        nota.duracao_ms = Math.round(performance.now() - inicio);
        fontes.registrar(nota);
      }
    },
  };
}

export const reunioesNoServidor = definirServidor({
  id: "reunioes",
  inventario,
  comandos: {},
  consultas: {},
  dadosDaConta: {
    async exportar({ banco, titular }: Contexto) {
      const { rows } = await sql`
        SELECT id, session_id, client_id, notice_version, authorized_at, version, document_id
        FROM meeting_publications WHERE owner_id = ${titular} ORDER BY id
      `.execute(banco);
      return { publications: rows };
    },
    async excluir({ banco, titular }: Contexto) {
      await sql`DELETE FROM meeting_publications WHERE owner_id = ${titular}`.execute(banco);
    },
  },
});
