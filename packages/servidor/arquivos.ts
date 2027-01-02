/** Porta da API de arquivos. O titular chega da sessão, nunca do corpo. */
import { type Id, identificador } from "@app/base/identificadores";
import { limparNomeDeArquivo } from "@app/base/nome-de-arquivo";
import type { ArmazenamentoDeArquivos } from "@app/conectores/armazenamento";
import { sql } from "kysely";
import type { FontesDaApi } from "./api.ts";
import type { Banco } from "./banco.ts";
import { lerComSessao } from "./identidade.ts";
import { exigirModuloLigado } from "./interruptores.ts";
import { contaComAceite } from "./lib/aceite.ts";
import { finalizarArquivo } from "./lib/arquivos-finalizar.ts";
import { pedirArquivo } from "./lib/arquivos-pedir.ts";
import { type Diagnostico, descreverFalha } from "./lib/diagnostico.ts";
import { donoDaFinalidade, finalidadesDosModulos } from "./lib/finalidades-de-arquivo.ts";
import { LIMITES } from "./lib/limites.ts";
import { Recusa } from "./lib/recusa.ts";
import { codigoPorVersao } from "./lib/versao.ts";
import type { Transacao } from "./modulo.ts";

async function lerCorpo(pedido: Request): Promise<Record<string, unknown> | null> {
  const pedacos: Uint8Array[] = [];
  let total = 0;
  for await (const pedaco of pedido.body ?? []) {
    total += pedaco.byteLength;
    if (total > LIMITES.arquivos.corpoPedidoBytes) return null;
    pedacos.push(pedaco);
  }
  try {
    const dados: unknown = JSON.parse(Buffer.concat(pedacos).toString("utf8"));
    return dados !== null && typeof dados === "object" && !Array.isArray(dados)
      ? (dados as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Os caminhos que a API atende, por esta lista mesma: a prova de rotas entra em cada um. */
export const CAMINHOS_DE_ARQUIVOS = [
  "/api/v1/arquivos/pedir",
  "/api/v1/arquivos/finalizar",
  "/api/v1/arquivos/[id]",
  "/api/v1/arquivos/leituras",
] as const;
const [PEDIR, FINALIZAR, , LEITURAS] = CAMINHOS_DE_ARQUIVOS;

export function criarApiDeArquivos(
  fontes: FontesDaApi & { armazenamento?: ArmazenamentoDeArquivos },
) {
  const finalidades = finalidadesDosModulos(fontes.modulos);
  return {
    async tratar(pedido: Request): Promise<Response> {
      const inicio = performance.now();
      const cabecalhos = new Headers({ "cache-control": "no-store" });
      const caminho = new URL(pedido.url).pathname;
      const lote = pedido.method === "POST" && caminho === LEITURAS;
      const escrita = pedido.method === "POST" && (caminho === PEDIR || caminho === FINALIZAR);
      const leitura =
        pedido.method === "GET"
          ? /^\/api\/v1\/arquivos\/([0-9a-f-]+)$/i.exec(caminho)?.[1]
          : undefined;
      const nota: Diagnostico = {
        evento: escrita ? "comando" : "consulta",
        nome: "arquivos",
        canal: null,
        codigo: "ok",
        duracao_ms: 0,
        request_id: fontes.ids.novo(),
      };
      let status = 200;
      let resposta: object;
      // A ordem é sessão, aceite e só depois corpo e formato: de quem não aceitou não se lê um
      // byte. Quem grava confere de novo na própria transação, porque o aceite pode mudar no meio.
      // A recusa que sai antes disso passa pela trava aqui, sem segunda leitura.
      let titular: Id | null = null;
      let leuConta = false;
      const vigiadas: typeof fontes = {
        ...fontes,
        conta: {
          ler: (banco, quem) => {
            leuConta = true;
            return fontes.conta.ler(banco, quem);
          },
        },
      };
      const conferirAceite = async () => {
        const quem = titular;
        if (quem && !leuConta)
          await fontes.banco.lerComoPessoa(quem, (banco) => contaComAceite(vigiadas, banco, quem));
      };
      try {
        const antigo = fontes.versoesMinimas && codigoPorVersao(pedido, fontes.versoesMinimas);
        if (antigo) throw new Recusa(antigo);
        const inicioDaSessao = fontes.relogio.agora();
        const sessao = await fontes.sessoes.sessaoDe(pedido, inicioDaSessao);
        if (!sessao) throw new Recusa("sem_sessao");
        if (!escrita && !leitura && !lote) throw new Recusa("nao_encontrado");
        if (pedido.headers.has("cookie")) {
          const conta = pedido.headers.get("x-app-account");
          if (!conta) throw new Recusa("invalido");
          if (conta !== sessao.titular) throw new Recusa("sem_sessao");
        }
        if (escrita || leitura || lote) titular = sessao.titular;
        nota.canal = sessao.canal;
        if (
          (escrita || lote) &&
          sessao.canal === "web" &&
          pedido.headers.get("origin") !== fontes.origem
        )
          throw new Recusa("sem_permissao");
        const capacidade = escrita ? "arquivos:escrever" : "arquivos:ler";
        if (sessao.capacidades !== "todas" && !sessao.capacidades.has(capacidade))
          throw new Recusa("sem_permissao");
        await fontes.interruptores?.exigirModulo({ id: "arquivos" });
        if (leitura) {
          let id: Id;
          try {
            id = identificador(leitura);
          } catch {
            throw new Recusa("nao_encontrado");
          }
          const linha = await fontes.banco.lerComoPessoa(sessao.titular, async (banco) => {
            await contaComAceite(vigiadas, banco, sessao.titular);
            const linhas = await sql<{
              current_key: string;
              media_type: string;
              stored_size: string;
              stored_sha256: Buffer;
              original_name: string;
              purpose: string;
              version_id: string;
            }>`
              SELECT o.current_key, o.original_name, o.purpose, v.id AS version_id, v.media_type, v.stored_size, v.stored_sha256
              FROM stored_objects o JOIN stored_versions v ON v.owner_id = o.owner_id AND v.id = o.current_version_id
              WHERE o.owner_id = ${sessao.titular} AND o.id = ${id} AND v.status = 'ready'
            `.execute(banco);
            const versao = linhas.rows[0];
            if (!versao) return null;
            const lerEntrada = finalidades[versao.purpose]?.lerEntrada;
            if (!lerEntrada) return versao;
            const entrada = await lerEntrada(banco, sessao.titular, id);
            return entrada ? { ...versao, original_name: entrada.nome } : null;
          });
          if (!linha) throw new Recusa("nao_encontrado");
          if (!fontes.armazenamento) throw new Recusa("indisponivel");
          const endereco = await fontes.armazenamento.enderecoLeitura({
            chave: linha.current_key,
            tipo: linha.media_type,
            imagemReprocessada: linha.media_type.startsWith("image/"),
          });
          if (new URL(endereco).origin === new URL(fontes.origem).origin)
            throw new Recusa("indisponivel");
          resposta = {
            data: {
              id,
              version_id: linha.version_id,
              url: endereco,
              type: linha.media_type,
              size: Number(linha.stored_size),
              sha256: linha.stored_sha256.toString("hex"),
              name:
                limparNomeDeArquivo(linha.original_name) ||
                (linha.media_type === "application/pdf" ? "documento.pdf" : "imagem"),
            },
          };
        } else {
          await conferirAceite();
          if (!/^application\/json\b/i.test(pedido.headers.get("content-type") ?? ""))
            throw new Recusa("invalido");
          const lido = await lerComSessao(
            sessao,
            fontes.relogio,
            () => lerCorpo(pedido),
            (agora) => fontes.sessoes.sessaoDe(pedido, agora, { renovar: false }),
            inicioDaSessao,
          );
          const sessaoAposCorpo = lido.sessao;
          if (
            sessaoAposCorpo.capacidades !== "todas" &&
            !sessaoAposCorpo.capacidades.has(capacidade)
          )
            throw new Recusa("sem_permissao");
          const corpo = lido.corpo;
          if (!corpo) throw new Recusa("invalido");
          if (lote) {
            if (
              typeof corpo.purpose !== "string" ||
              !Array.isArray(corpo.ids) ||
              !corpo.ids.length ||
              corpo.ids.length > 128
            )
              throw new Recusa("invalido");
            const finalidade = corpo.purpose;
            const autorizar = finalidades[finalidade]?.imagensVisiveis;
            if (!autorizar || !finalidades[finalidade]?.imagem) throw new Recusa("invalido");
            const armazenamento = fontes.armazenamento;
            if (!armazenamento) throw new Recusa("indisponivel");
            let ids: Id[];
            try {
              ids = corpo.ids.map((id) => identificador(id));
            } catch {
              throw new Recusa("invalido");
            }
            const quem = sessaoAposCorpo.titular;
            const linhas = await fontes.banco.lerComoPessoa(quem, async (banco) => {
              await contaComAceite(vigiadas, banco, quem);
              const autorizadas = await autorizar(banco, quem, ids);
              const { rows } = await sql<{
                id: string;
                current_key: string;
                media_type: string;
                stored_size: string;
                stored_sha256: Buffer;
              }>`
                SELECT o.id, o.current_key, v.media_type, v.stored_size, v.stored_sha256
                FROM stored_objects o JOIN stored_versions v ON v.owner_id=o.owner_id AND v.id=o.current_version_id
                WHERE o.owner_id=${quem} AND o.id = ANY(${ids}::uuid[]) AND o.purpose=${finalidade}
                AND v.status='ready' AND v.media_type IN ('image/jpeg','image/png')
              `.execute(banco);
              return rows.filter(({ id }) => autorizadas.has(id));
            });
            resposta = {
              data: await Promise.all(
                linhas.map(async (linha) => {
                  const url = await armazenamento.enderecoLeitura({
                    chave: linha.current_key,
                    tipo: linha.media_type,
                    imagemReprocessada: true,
                  });
                  if (new URL(url).origin === new URL(fontes.origem).origin)
                    throw new Recusa("indisponivel");
                  return {
                    id: linha.id,
                    url,
                    type: linha.media_type,
                    size: Number(linha.stored_size),
                    sha256: linha.stored_sha256.toString("hex"),
                  };
                }),
              ),
            };
          } else if (caminho.endsWith("/pedir")) {
            if (typeof corpo.purpose !== "string" || !Object.hasOwn(finalidades, corpo.purpose))
              throw new Recusa("invalido");
            const finalidade = finalidades[corpo.purpose];
            // Envio novo é escrita do módulo dono da finalidade; ler o que já existe continua.
            const dono = donoDaFinalidade(fontes.modulos, corpo.purpose);
            if (dono)
              await fontes.banco.lerComoPessoa(sessaoAposCorpo.titular, (banco) =>
                exigirModuloLigado(fontes.interruptores, dono, {
                  banco,
                  titular: sessaoAposCorpo.titular,
                }),
              );
            if (
              !finalidade ||
              !Number.isSafeInteger(finalidade.tamanhoMaximo) ||
              finalidade.tamanhoMaximo < 1
            )
              throw new Recusa("indisponivel");
            if (
              typeof corpo.size !== "number" ||
              !Number.isSafeInteger(corpo.size) ||
              corpo.size < 1
            )
              throw new Recusa("invalido");
            const teto = Math.min(
              finalidade.tamanhoMaximo,
              finalidade.imagem ? LIMITES.arquivos.imagemBytes : LIMITES.arquivos.arquivoBytes,
            );
            if (corpo.size > teto) {
              nota.codigo = "limite_excedido";
              status = 400;
              const megabytes = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 6 }).format(
                teto / 1_000_000,
              );
              const bytes = new Intl.NumberFormat("pt-BR").format(teto);
              resposta = {
                error: {
                  code: "limite_excedido",
                  message: `O tamanho máximo é ${megabytes} MB (${bytes} bytes).`,
                },
              };
            } else {
              if (!fontes.armazenamento) throw new Recusa("indisponivel");
              resposta = await pedirArquivo(vigiadas, sessaoAposCorpo, corpo, fontes.armazenamento);
            }
          } else {
            if (!fontes.armazenamento) throw new Recusa("indisponivel");
            resposta = await finalizarArquivo(
              vigiadas,
              sessaoAposCorpo,
              corpo,
              fontes.armazenamento,
              finalidades,
            );
          }
        }
      } catch (erro) {
        let recusa = erro instanceof Recusa ? erro : new Recusa("indisponivel");
        if (recusa !== erro) nota.falha = descreverFalha(erro);
        // Sem permissão continua sem permissão: só o que fala do pedido ou do serviço cede.
        if (["invalido", "nao_encontrado", "indisponivel"].includes(recusa.codigo))
          await conferirAceite().catch((pendente: unknown) => {
            if (pendente instanceof Recusa) recusa = pendente;
          });
        nota.codigo = recusa.codigo;
        status = recusa.status;
        resposta = { error: { code: recusa.codigo, message: recusa.message } };
      }
      nota.duracao_ms = Math.round(performance.now() - inicio);
      fontes.registrar(nota);
      return Response.json(resposta, { status, headers: cabecalhos });
    },
  };
}

export type ResultadoDaFinalizacao =
  | { resultado: "publicada" }
  /** Outro dono da conferência ainda está com ela: não é falha. */
  | { resultado: "esperar" }
  | { resultado: "recusada"; codigo: string };

/**
 * A mesma finalização da rota, pedida por um trabalho em nome de quem já escolheu o arquivo. Quem
 * chama traz o número da operação, e repetir reencontra o recibo. A conta suspensa e o
 * armazenamento fora do ar sobem como erro, para a fila tentar depois.
 */
export function criarFinalizadorDoServico(
  fontes: FontesDaApi & { armazenamento: ArmazenamentoDeArquivos },
) {
  const finalidades = finalidadesDosModulos(fontes.modulos);
  return async (
    titular: Id,
    pedido: { id: Id; version_id: Id; operation_id: Id },
  ): Promise<ResultadoDaFinalizacao> => {
    try {
      await finalizarArquivo(
        fontes,
        {
          titular,
          canal: "trabalho",
          cliente: "trabalho",
          capacidades: "todas",
          doAplicativo: true,
        },
        pedido,
        fontes.armazenamento,
        finalidades,
      );
      return { resultado: "publicada" };
    } catch (erro) {
      if (!(erro instanceof Recusa)) throw erro;
      if (erro.codigo === "em_andamento") return { resultado: "esperar" };
      if (erro.codigo === "conta_suspensa" || erro.codigo === "indisponivel") throw erro;
      return { resultado: "recusada", codigo: erro.codigo };
    }
  };
}

/** Metadados e chaves das versões guardadas, para uma futura exportação do titular. */
export async function consultarArquivosParaExportacao(banco: Transacao, titular: Id) {
  return (
    await sql<{
      id: string;
      version_id: string;
      storage_key: string;
      original_name: string;
      purpose: string;
      media_type: string;
      stored_size: string;
      stored_sha256: Buffer;
      is_current: boolean;
      availability: "current" | "unverified";
    }>`SELECT o.id, v.id AS version_id, v.final_key AS storage_key, v.original_name,
      o.purpose, v.media_type, v.stored_size, v.stored_sha256,
      coalesce(o.current_version_id = v.id, false) AS is_current,
      CASE WHEN o.current_version_id = v.id THEN 'current' ELSE 'unverified' END AS availability
      FROM stored_objects o JOIN stored_versions v ON v.owner_id = o.owner_id AND v.object_id = o.id
      WHERE o.owner_id = ${titular} AND v.status = 'ready' ORDER BY o.id, v.sequence`.execute(banco)
  ).rows;
}

/** Enumera chaves; somente a fila privada determina o prazo para apagá-las. */
export async function consultarChavesParaExclusao(banco: Transacao, titular: Id) {
  return (
    await sql<{ storage_key: string; kind: string }>`
    SELECT storage_key, kind FROM stored_keys WHERE owner_id = ${titular}
    ORDER BY storage_key`.execute(banco)
  ).rows;
}

/** A lista não apaga: MC21-01 terá de coordenar a remoção com escritores em voo. */
export async function consultarChavesParaLimpeza(banco: Banco, corte: Date) {
  if (!Number.isFinite(corte.getTime())) throw new Error("Corte inválido.");
  return banco.comoExecutor(
    async (transacao) =>
      (
        await sql<{ storage_key: string; remove_after: Date; not_before: Date }>`
      SELECT * FROM storage_private.chaves_vencidas_com_prazo(${corte})`.execute(transacao)
      ).rows,
  );
}
