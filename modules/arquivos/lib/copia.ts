/**
 * A cópia de um arquivo escolhido no Google Drive (ADR 0116). Os identificadores do arquivo, da
 * versão e da finalização nascem com o pedido, antes de qualquer efeito. Um trabalho baixa, outro
 * finaliza pelo caminho do envio, e a fila só observa: o recibo da finalização é a verdade.
 * A origem chega por porta: a credencial fica no módulo das conexões e não passa por aqui.
 */
import { createHash, randomUUID } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import { limparNomeDeArquivo } from "@app/base/nome-de-arquivo";
import type { Instante } from "@app/base/tempo";
import { type ArmazenamentoDeArquivos, LIMITES_DE_ARQUIVOS } from "@app/conectores/armazenamento";
import { FalhaDaCopiaGoogle, type MetadadosParaCopia } from "@app/conectores/google/copia-drive";
import { exigirCotaDeArquivo, Recusa } from "@app/servidor/api";
import type { Banco } from "@app/servidor/banco";
import {
  type Alvo,
  agendar,
  CANAIS,
  type Canal,
  type ComandoComImpedimento,
  type Contexto,
  consultaDeFora,
  type DeclaracaoDeTabela,
  type Entidade,
  type Impedimento,
  type Ler,
  parteDaContaPorId,
  type Trabalho,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import type { z } from "zod";
import {
  type CopiaDoDrive,
  cancelamentoDaCopia,
  dadosDaCopiaDoGoogle,
  type FormatoDaCopia,
  LIMITE_ENVIO,
  LIMITE_IMAGEM,
  type MetadadosDaCopiaDoDrive,
  MOTIVOS_DA_COPIA,
  type MotivoDaFalhaDaCopia,
  PRAZO_DO_DOWNLOAD_DA_COPIA_MS,
  pedidoDeMetadadosDaCopia,
  semParametros,
} from "../contrato.ts";
import { type EntradaDaArvore, verificarDestino } from "../dominio.ts";

export const TIPO_DA_COPIA = "copiaDoGoogle";
export const TIPO_PARA_FINALIZAR = "copiaParaFinalizar";
/** O teto do Google para o que ele converte; o que se guarda inteiro na memória. */
const LIMITE_DA_EXPORTACAO = 10_000_000;
const ESPERA_DA_FINALIZACAO_MS = 60_000;
const ESPERA_DA_RENOVACAO_MS = 60_000;
/** Passado isto desde o pedido, o Google recusando ainda o acesso, a cópia falha. */
const PRAZO_DA_RENOVACAO_MS = 2 * 3_600_000;
const DOCUMENTO_DO_GOOGLE = "application/vnd.google-apps.";

export interface AlvoDaCopia {
  conexao: Id;
  /** O item escolhido no seletor, pelo identificador local. */
  item: Id;
}

export type FinalizacaoDaCopia =
  { resultado: "publicada" } | { resultado: "esperar" } | { resultado: "recusada"; codigo: string };

/**
 * O Google recusou o acesso. Quem pode gravar pede a renovação; o acesso em si fica com o módulo
 * das conexões e não passa por aqui.
 */
export interface RenovacaoDaCopia {
  renovar(contexto: Contexto): Promise<void>;
}

/** O que a montagem entrega para a cópia funcionar. Sem isto, o pedido é recusado. */
export interface FontesDaCopia {
  habilitado: boolean;
  /** As mesmas cotas de conta nova do envio comum (ADR 0066). */
  cotasDeContaNova: () => Parameters<typeof exigirCotaDeArquivo>[2];
  /** A entrada saiu fora de um comando: quem acompanha o Drive precisa saber, como a busca. */
  avisarRetirada?: (contexto: Contexto, arquivo: Id) => Promise<void>;
  /** A geração da permissão vigente, ou nulo quando a conta, a permissão ou o item saíram. */
  autorizar(
    contexto: Pick<Contexto, "banco" | "titular">,
    alvo: AlvoDaCopia,
  ): Promise<number | null>;
  /** Fora de transação. Nulo quer dizer que o acesso não vale mais. */
  metadados(
    ler: Ler,
    alvo: AlvoDaCopia & { sinal: AbortSignal },
  ): Promise<{ metadados: MetadadosParaCopia; geracao: number } | RenovacaoDaCopia | null>;
  /**
   * Abre o conteúdo e entrega o fluxo a `usar`, enquanto a credencial vale. Falso: o acesso não
   * vale mais. O erro de `usar` sobe como veio.
   */
  receber(
    ler: Ler,
    pedido: AlvoDaCopia & {
      geracao: number;
      metadados: MetadadosParaCopia;
      formato: FormatoDaCopia;
      sinal: AbortSignal;
    },
    usar: (conteudo: {
      bytes: ReadableStream<Uint8Array>;
      extensao: string | null;
    }) => Promise<void>,
  ): Promise<boolean | RenovacaoDaCopia>;
  finalizar(
    titular: Id,
    pedido: { id: Id; version_id: Id; operation_id: Id },
  ): Promise<FinalizacaoDaCopia>;
}

/** O que a cópia usa do Drive, sem o módulo importar a própria porta. */
export interface DriveDaCopia {
  arvore(contexto: Contexto): Promise<EntradaDaArvore[]>;
  travarDrive(contexto: Contexto): Promise<void>;
  apagarObjetos(contexto: Contexto, ids: string[]): Promise<void>;
  agendarRemocoes(contexto: Contexto, chaves: string[], modo: "apagadas"): Promise<void>;
  recusa(motivo: "destino_invalido" | "profundidade" | "pasta_cheia"): Impedimento;
}

interface Linha {
  id: Id;
  version: number;
  connection_id: Id;
  item_id: Id;
  generation: number;
  source_version: string;
  format: FormatoDaCopia;
  parent_id: Id | null;
  name: string | null;
  object_id: Id;
  version_id: Id;
  final_operation_id: Id;
  status: CopiaDoDrive["estado"];
  reason: MotivoDaFalhaDaCopia | null;
  /** A primeira recusa do acesso pelo Google, de onde conta o prazo da renovação. */
  refused_at: Date | null;
  created_at: Date;
  changed_at: Date;
  changed_channel: Canal;
}

async function lerCopia({ banco, titular }: Contexto, id: Id, travar = false) {
  const { rows } = await sql<Linha>`SELECT * FROM drive_copies
    WHERE owner_id = ${titular} AND id = ${id} ${travar ? sql`FOR UPDATE` : sql``}`.execute(banco);
  return rows[0] ?? null;
}

async function marcar(
  { banco, titular, agora }: Contexto,
  copia: Linha,
  estado: CopiaDoDrive["estado"],
  motivo: MotivoDaFalhaDaCopia | null,
  nome: string | null = null,
) {
  await sql`UPDATE drive_copies SET status = ${estado}, reason = ${motivo},
      name = coalesce(${nome}, name), version = version + 1, changed_at = ${agora},
      changed_channel = 'trabalho'
    WHERE owner_id = ${titular} AND id = ${copia.id}`.execute(banco);
}

/** O Google não diz o mesmo que o Drive aceita num nome. Sobrando nada, um nome neutro. */
function nomeDaCopia(original: string, extensao: string | null = null) {
  const limpo =
    limparNomeDeArquivo(original.replace(/[\\/\p{Cc}]/gu, "-")) || "Arquivo do Google Drive";
  const sufixo = extensao && !limpo.toLowerCase().endsWith(extensao.toLowerCase()) ? extensao : "";
  return `${limpo.slice(0, 255 - sufixo.length).toWellFormed()}${sufixo}`;
}

/** Mesmo nome na pasta ganha número antes da extensão: a cópia não substitui nada. */
function nomeLivre(vizinhos: readonly EntradaDaArvore[], nome: string) {
  const chave = (texto: string) => texto.normalize("NFC").trim().toLowerCase();
  const usados = new Set(vizinhos.map((item) => chave(item.name)));
  const ponto = nome.lastIndexOf(".");
  const [base, extensao] = ponto > 0 ? [nome.slice(0, ponto), nome.slice(ponto)] : [nome, ""];
  let candidato = nome;
  for (let numero = 2; usados.has(chave(candidato)); numero++) {
    const fim = ` (${numero})${extensao}`;
    candidato = `${base.slice(0, 255 - fim.length).toWellFormed()}${fim}`;
  }
  return candidato;
}

/** A finalidade sai dos bytes, nunca do que o Google declarou. A finalização confere de novo. */
function finalidadeDosBytes(inicio: Buffer, cauda: Buffer, tamanho: number) {
  if (
    /^%PDF-[12]\.[0-9]/.test(inicio.toString("latin1")) &&
    /%%EOF\s*$/.test(cauda.toString("latin1"))
  )
    return "drive_pdf";
  const imagem =
    inicio.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
    inicio.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return imagem && tamanho <= LIMITE_IMAGEM ? "drive_imagem" : "drive_comum";
}

class ConteudoVazio extends Error {}

/** Grava na chave reservada e devolve o tamanho e o resumo do que passou. */
async function guardar(
  armazenamento: ArmazenamentoDeArquivos,
  chave: string,
  bytes: ReadableStream<Uint8Array>,
  declarado: number | null,
) {
  const resumo = createHash("sha256");
  let inicio = Buffer.alloc(0);
  let cauda = Buffer.alloc(0);
  let tamanho = 0;
  const observar = (parte: Uint8Array) => {
    tamanho += parte.byteLength;
    resumo.update(parte);
    if (inicio.length < 8) inicio = Buffer.concat([inicio, parte.subarray(0, 8 - inicio.length)]);
    cauda = Buffer.from(Buffer.concat([cauda, parte.subarray(-2048)]).subarray(-2048));
  };
  if (declarado !== null) {
    // Com o tamanho conhecido, os bytes passam direto: a porta recusa o que vier a mais ou a menos.
    await armazenamento.gravar({
      chave,
      tamanho: declarado,
      bytes: bytes.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(parte, controle) {
            observar(parte);
            controle.enqueue(parte);
          },
        }),
      ),
    });
    if (tamanho !== declarado) throw new Error("Tamanho inválido.");
  } else {
    const partes: Uint8Array[] = [];
    for await (const parte of bytes) {
      observar(parte);
      if (tamanho > LIMITE_DA_EXPORTACAO) throw new FalhaDaCopiaGoogle("exportacao_grande");
      partes.push(parte);
    }
    if (!tamanho) throw new ConteudoVazio();
    const inteiro = Buffer.concat(partes);
    await armazenamento.gravar({
      chave,
      tamanho,
      bytes: new ReadableStream<Uint8Array>({
        start(controle) {
          controle.enqueue(inteiro);
          controle.close();
        },
      }),
    });
  }
  return {
    tamanho,
    resumo: resumo.digest(),
    finalidade: finalidadeDosBytes(inicio, cauda, tamanho),
  };
}

/** Só o que não muda tentando de novo. O resto sobe, e a fila repete. */
function motivoDaOrigem(erro: unknown): MotivoDaFalhaDaCopia | null {
  if (erro instanceof ConteudoVazio) return "conteudo_invalido";
  if (!(erro instanceof FalhaDaCopiaGoogle) || erro.codigo === "indisponivel") return null;
  return erro.codigo;
}

type Baixado =
  | { tipo: "nada" }
  | ({ tipo: "renovar"; nome: string | null } & RenovacaoDaCopia)
  | { tipo: "falha"; motivo: MotivoDaFalhaDaCopia; nome: string | null }
  | ({ tipo: "baixada"; chave: string; nome: string } & Awaited<ReturnType<typeof guardar>>);
type Finalizado = { tipo: "nada" } | ({ tipo: "finalizada" } & { fim: FinalizacaoDaCopia });
export type PreparadoDaCopia = Baixado | Finalizado;

/** A fila também chama `desistir` quando não haverá outra tentativa, na transação que a registra. */
export type TrabalhoDaCopia = Trabalho<PreparadoDaCopia> & {
  desistir(contexto: Contexto, alvo: Alvo): Promise<void>;
};

export function criarCopiaDoDrive(
  drive: DriveDaCopia,
  opcoes: {
    fontes?: FontesDaCopia;
    banco?: Banco;
    armazenamento?: ArmazenamentoDeArquivos;
  },
) {
  const { banco: bancoDoServico, armazenamento } = opcoes;
  const fontes =
    opcoes.fontes?.habilitado && bancoDoServico && armazenamento ? opcoes.fontes : null;
  const alvoDe = (copia: Linha) => ({ conexao: copia.connection_id, item: copia.item_id });

  const entidade: Entidade = {
    tipo: TIPO_DA_COPIA,
    async ler(contexto, id) {
      const copia = await lerCopia(contexto, id);
      return copia
        ? {
            versao: copia.version,
            campos: {
              connection_id: copia.connection_id,
              item_id: copia.item_id,
              formato: copia.format,
              versao_origem: copia.source_version,
              destino: copia.parent_id,
              estado: copia.status,
              motivo: copia.reason,
            },
            alteradoEm: copia.changed_at.toISOString() as Instante,
            canal: copia.changed_channel,
          }
        : null;
    },
    async inserir(contexto, id, alteracao) {
      const { banco, titular } = contexto;
      const pedido = dadosDaCopiaDoGoogle.parse(alteracao.campos);
      const geracao = await fontes?.autorizar(contexto, {
        conexao: pedido.connection_id as Id,
        item: pedido.item_id as Id,
      });
      if (geracao === undefined || geracao === null) throw new Error("Origem sem permissão.");
      await sql`INSERT INTO drive_copies (owner_id, id, version, connection_id, item_id, generation,
          source_version, format, parent_id, object_id, version_id, final_operation_id, created_at,
          changed_at, changed_channel)
        VALUES (${titular}, ${id}, ${alteracao.versao}, ${pedido.connection_id}, ${pedido.item_id},
          ${geracao}, ${pedido.versao_origem}, ${pedido.formato}, ${pedido.destino},
          gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), ${alteracao.agora},
          ${alteracao.agora}, ${alteracao.canal})`.execute(banco);
    },
    /** A única edição que se pede é o cancelamento; o resto é dos trabalhos. */
    async atualizar(contexto, id) {
      const copia = await lerCopia(contexto, id, true);
      if (copia?.status === "copiando") await compensar(contexto, copia, "cancelada");
    },
    async remover() {
      throw new Error("A cópia não é excluída por comando.");
    },
  };

  const copiarDoGoogle: ComandoComImpedimento = {
    acaoUtil: true,
    operacao: "criar",
    entidade,
    soNoAplicativo: true,
    campos: dadosDaCopiaDoGoogle,
    async impedimento(contexto, id, campos) {
      const pedido = dadosDaCopiaDoGoogle.parse(campos);
      if (!pedido.confirmou_organizacao)
        return {
          code: "confirmacao_necessaria",
          message: "Confirme o aviso sobre a conta antes de copiar.",
        };
      const alvo = { conexao: pedido.connection_id as Id, item: pedido.item_id as Id };
      if ((await fontes?.autorizar(contexto, alvo)) == null)
        return {
          code: "sem_permissao",
          message: "Reconecte a conta do Google e escolha o arquivo outra vez.",
        };
      // O mesmo teto dos envios abertos, contado sob a trava do titular.
      await drive.travarDrive(contexto);
      const andando = await sql<{ total: string }>`SELECT count(*) AS total FROM drive_copies
        WHERE owner_id = ${contexto.titular} AND status = 'copiando'`.execute(contexto.banco);
      if (Number(andando.rows[0]?.total) >= LIMITES_DE_ARQUIVOS.enviosAbertos)
        return {
          code: "limite_copias",
          message: `Você já tem ${LIMITES_DE_ARQUIVOS.enviosAbertos} cópias em andamento. Espere uma terminar.`,
        };
      const falta = verificarDestino(await drive.arvore(contexto), {
        id,
        parent_id: pedido.destino,
        name: id,
        kind: "file",
        trash_id: null,
      });
      if (falta === "destino_invalido" || falta === "profundidade" || falta === "pasta_cheia")
        return drive.recusa(falta);
      return null;
    },
  };

  /**
   * Cancelar é compensar: sob o contador do titular, o mesmo que a publicação trava, a cópia já
   * publicada é recusada aqui e fica; a que ainda não publicou não publica mais.
   */
  const cancelarCopiaDoGoogle: ComandoComImpedimento = {
    acaoUtil: true,
    operacao: "editar",
    entidade,
    soNoAplicativo: true,
    campos: cancelamentoDaCopia,
    jaCumprido: (atual) => atual.campos.estado === "falhou",
    async impedimento(contexto, id) {
      await drive.travarDrive(contexto);
      const copia = await lerCopia(contexto, id, true);
      if (copia && (copia.status === "pronta" || (await publicada(contexto, copia))))
        return { code: "copia_pronta", message: "A cópia já ficou pronta e continua no Drive." };
      return null;
    },
  };

  const consultas = {
    metadadosDaCopiaDoGoogle: consultaDeFora<z.infer<typeof pedidoDeMetadadosDaCopia>>({
      soNoAplicativo: true,
      entrada: pedidoDeMetadadosDaCopia,
      async deFora(ler, pedido, contar, gravar): Promise<MetadadosDaCopiaDoDrive> {
        if (!fontes) return { disponivel: false, motivo: "origem_indisponivel" };
        try {
          const achado = await fontes.metadados(ler, {
            conexao: pedido.conexao as Id,
            item: pedido.item as Id,
            sinal: AbortSignal.timeout(8_000),
          });
          if (!achado) return { disponivel: false, motivo: "acesso_revogado" };
          if ("renovar" in achado) {
            // Não conseguindo gravar, a próxima chamada recusada pede de novo.
            await gravar((contexto) => achado.renovar(contexto)).catch(() => {});
            return { disponivel: false, motivo: "origem_indisponivel" };
          }
          const { nome, tipo, tamanho, versao, podeBaixar, organizacao } = achado.metadados;
          const nativo = tipo.startsWith(DOCUMENTO_DO_GOOGLE);
          contar(1);
          return {
            disponivel: true,
            nome,
            tipo,
            nativo,
            tamanho: nativo ? null : tamanho,
            versao,
            pode_baixar: podeBaixar,
            organizacao,
          };
        } catch (erro) {
          return { disponivel: false, motivo: motivoDaOrigem(erro) ?? "origem_indisponivel" };
        }
      },
    }),
    copiasDoGoogle: {
      soNoAplicativo: true as const,
      entrada: semParametros,
      async carregar({ banco, titular }: Contexto) {
        const { rows } = await sql<Linha & { entry_id: string | null }>`
          SELECT c.*, e.id AS entry_id FROM drive_copies c
          LEFT JOIN drive_entries e ON e.owner_id = c.owner_id AND e.object_id = c.object_id
          WHERE c.owner_id = ${titular} ORDER BY c.created_at DESC, c.id LIMIT 50`.execute(banco);
        return rows;
      },
      montar: (linhas: (Linha & { entry_id: string | null })[]): { copias: CopiaDoDrive[] } => ({
        copias: linhas.map((copia) => ({
          id: copia.id,
          versao: copia.version,
          estado: copia.status,
          motivo: copia.reason,
          formato: copia.format,
          arquivo: copia.entry_id,
          criada_em: copia.created_at.toISOString(),
          conexao: copia.connection_id,
          item: copia.item_id,
          nome: copia.name,
          destino: copia.parent_id,
        })),
      }),
    },
  };

  async function publicada({ banco, titular }: Contexto, copia: Linha) {
    const { rows } = await sql`SELECT 1 FROM stored_versions
      WHERE owner_id = ${titular} AND id = ${copia.version_id} AND status = 'ready'`.execute(banco);
    return rows.length > 0;
  }

  /**
   * Desfaz o que a cópia criou, na transação de quem chama, já com o contador e a linha travados.
   * O que já foi publicado fica, e o arquivo que ganhou outra versão da pessoa também.
   */
  async function compensar(contexto: Contexto, copia: Linha, motivo: MotivoDaFalhaDaCopia) {
    if (await publicada(contexto, copia)) return marcar(contexto, copia, "pronta", null);
    const { banco, titular } = contexto;
    const outra = await sql`SELECT 1 FROM stored_versions WHERE owner_id = ${titular}
      AND object_id = ${copia.object_id} AND id <> ${copia.version_id}`.execute(banco);
    if (!outra.rows.length) await retirar(contexto, copia.object_id);
    await marcar(contexto, copia, "falhou", motivo);
  }

  /** A entrada sai de vez, como na lixeira esvaziada: não sobra item que nunca existiu. */
  async function retirar(contexto: Contexto, objeto: Id) {
    const { banco, titular } = contexto;
    const chaves = await sql<{ storage_key: string }>`SELECT storage_key FROM stored_keys
      WHERE owner_id = ${titular} AND object_id = ${objeto}`.execute(banco);
    const saiu = await sql<{ id: Id }>`DELETE FROM drive_entries
      WHERE owner_id = ${titular} AND object_id = ${objeto} RETURNING id`.execute(banco);
    // Sem o aviso, as palavras do nome ficariam no índice da busca.
    for (const { id } of saiu.rows) await fontes?.avisarRetirada?.(contexto, id);
    await drive.apagarObjetos(contexto, [objeto]);
    await drive.agendarRemocoes(
      contexto,
      chaves.rows.map(({ storage_key }) => storage_key),
      "apagadas",
    );
  }

  const agendarTrabalho = (contexto: Contexto, copia: Linha, tipo: string, espera = 0) =>
    agendar(contexto, {
      id: randomUUID() as Id,
      modulo: "arquivos",
      tipo,
      entidade: copia.id,
      ...(espera && {
        para: new Date(Date.parse(contexto.agora) + espera).toISOString() as Instante,
      }),
    });

  /** A cota de conta nova, como o envio a cobra. Falso: não cabe. */
  async function cabeNaCota({ banco, titular }: Contexto, tamanho: number) {
    try {
      await exigirCotaDeArquivo(banco, titular, fontes?.cotasDeContaNova() ?? null, tamanho);
      return true;
    } catch (erro) {
      if (erro instanceof Recusa && erro.codigo === "limite_arquivos_conta_nova") return false;
      throw erro;
    }
  }

  async function baixar(id: Id, ler: Ler): Promise<Baixado> {
    const copia = await ler((contexto) => lerCopia(contexto, id));
    // Com a versão criada, o download já foi aproveitado.
    if (copia?.status !== "copiando" || !fontes || !bancoDoServico || !armazenamento)
      return { tipo: "nada" };
    const alvo = alvoDe(copia);
    let nome: string | null = null;
    const falha = (motivo: MotivoDaFalhaDaCopia) => ({ tipo: "falha" as const, motivo, nome });
    if ((await ler((contexto) => fontes.autorizar(contexto, alvo))) !== copia.generation)
      return falha("acesso_revogado");
    const sinal = AbortSignal.timeout(PRAZO_DO_DOWNLOAD_DA_COPIA_MS);
    const renovacao = ({ renovar }: RenovacaoDaCopia) => ({
      tipo: "renovar" as const,
      renovar,
      nome,
    });
    try {
      const antes = await fontes.metadados(ler, { ...alvo, sinal });
      if (antes && "renovar" in antes) return renovacao(antes);
      if (!antes || antes.geracao !== copia.generation) return falha("acesso_revogado");
      const { metadados } = antes;
      const nativo = metadados.tipo.startsWith(DOCUMENTO_DO_GOOGLE);
      nome = nomeDaCopia(metadados.nome);
      if (!metadados.podeBaixar) return falha("download_proibido");
      if (metadados.versao !== copia.source_version) return falha("origem_mudou");
      if (nativo === (copia.format === "original")) return falha("formato_indisponivel");
      if (!nativo && metadados.tamanho === 0) return falha("conteudo_invalido");
      if (!nativo && metadados.tamanho !== null && metadados.tamanho > LIMITE_ENVIO)
        return falha("arquivo_grande");
      // Com o tamanho conhecido, a cota é cobrada antes do primeiro byte; o documento do Google
      // ainda não tem tamanho, e é cobrado de novo na gravação.
      const esperado = nativo ? 1 : (metadados.tamanho ?? 1);
      if (!(await ler((contexto) => cabeNaCota(contexto, esperado))))
        return falha("cota_conta_nova");

      // A chave entra na fila de remoção antes do primeiro byte: se cair, a limpeza apaga.
      const titular = await ler(async (contexto) => contexto.titular);
      const chave = await bancoDoServico.comoPessoa(titular, async (banco) => {
        const { rows } = await sql<{
          chave: string;
        }>`SELECT storage_private.reservar_chegada_da_copia() AS chave`.execute(banco);
        if (!rows[0]) throw new Error("Reserva de arquivo indisponível.");
        return rows[0].chave;
      });
      const recebido: {
        bytes?: Awaited<ReturnType<typeof guardar>>;
        extensao: string | null;
      } = { extensao: null };
      const aberto = await fontes.receber(
        ler,
        { ...alvo, geracao: antes.geracao, metadados, formato: copia.format, sinal },
        async (conteudo) => {
          recebido.extensao = conteudo.extensao;
          recebido.bytes = await guardar(
            armazenamento,
            chave,
            conteudo.bytes,
            nativo ? null : metadados.tamanho,
          );
        },
      );
      const { bytes, extensao } = recebido;
      if (typeof aberto === "object") return renovacao(aberto);
      if (!aberto || !bytes) return falha("acesso_revogado");
      // A versão é conferida outra vez: não rotular como uma versão os bytes de outra.
      const depois = await fontes.metadados(ler, { ...alvo, sinal });
      if (depois && "renovar" in depois) return renovacao(depois);
      if (!depois || depois.geracao !== copia.generation) return falha("acesso_revogado");
      if (depois.metadados.versao !== copia.source_version) return falha("origem_mudou");
      return { tipo: "baixada", chave, nome: nomeDaCopia(metadados.nome, extensao), ...bytes };
    } catch (erro) {
      const motivo = motivoDaOrigem(erro);
      if (!motivo) throw erro;
      return falha(motivo);
    }
  }

  async function gravarDownload(
    contexto: Contexto,
    copia: Linha,
    acoes: Parameters<Trabalho["gravar"]>[2],
    baixado: Exclude<Baixado, { tipo: "nada" }>,
  ) {
    if (baixado.tipo === "renovar") {
      const agora = Date.parse(contexto.agora);
      if (agora - (copia.refused_at?.getTime() ?? agora) > PRAZO_DA_RENOVACAO_MS)
        return marcar(contexto, copia, "falhou", "acesso_revogado", baixado.nome);
      // Sem mudar a versão: quem está vendo a cópia ainda pode cancelar.
      await sql`UPDATE drive_copies SET refused_at = coalesce(refused_at, ${contexto.agora})
        WHERE owner_id = ${contexto.titular} AND id = ${copia.id}`.execute(contexto.banco);
      await baixado.renovar(contexto);
      return agendarTrabalho(contexto, copia, TIPO_DA_COPIA, ESPERA_DA_RENOVACAO_MS);
    }
    if (baixado.tipo === "falha")
      return marcar(contexto, copia, "falhou", baixado.motivo, baixado.nome);
    if ((await fontes?.autorizar(contexto, alvoDe(copia))) !== copia.generation)
      return marcar(contexto, copia, "falhou", "acesso_revogado", baixado.nome);
    const { banco, titular } = contexto;
    const entradas = await drive.arvore(contexto);
    const nome = nomeLivre(
      entradas.filter((item) => item.parent_id === copia.parent_id && item.trash_id === null),
      baixado.nome,
    );
    // Sob a trava do titular, como o envio: o que já está guardado não muda enquanto se confere.
    if (!(await cabeNaCota(contexto, baixado.tamanho)))
      return marcar(contexto, copia, "falhou", "cota_conta_nova", nome);
    // A mesma reserva do envio: objeto, chave de chegada e versão com tamanho e resumo declarados.
    await sql`INSERT INTO stored_objects (owner_id, id, purpose, original_name, created_at)
      VALUES (${titular}, ${copia.object_id}, ${baixado.finalidade}, ${nome},
        statement_timestamp())`.execute(banco);
    const assumida = await sql<{ ok: boolean }>`SELECT storage_private.assumir_chegada_da_copia(
      ${baixado.chave}::uuid, ${copia.object_id}::uuid, ${copia.version_id}::uuid) AS ok`.execute(
      banco,
    );
    // Sem a reserva, os bytes já não valem: desfaz tudo, e a próxima tentativa baixa de novo.
    if (!assumida.rows[0]?.ok) throw new Error("Reserva de arquivo vencida.");
    await sql`INSERT INTO stored_versions (owner_id, id, object_id, sequence, operation_id,
        original_name, arrival_key, declared_size, declared_sha256, created_at, expires_at)
      SELECT owner_id, version_id, object_id, 1, ${randomUUID()}, ${nome}, storage_key,
        ${baixado.tamanho}, ${baixado.resumo}, created_at, created_at + interval '15 minutes'
      FROM stored_keys WHERE owner_id = ${titular} AND storage_key = ${baixado.chave}`.execute(
      banco,
    );
    const registrada = await acoes.comandar("registrarEnvioDoDrive", {
      entityId: copia.object_id,
      changes: { name: { next: nome }, parent_id: { next: copia.parent_id } },
    });
    if (registrada.result !== "applied") {
      await retirar(contexto, copia.object_id);
      return marcar(contexto, copia, "falhou", "destino_indisponivel", nome);
    }
    await marcar(contexto, copia, "copiando", null, nome);
    await agendarTrabalho(contexto, copia, TIPO_PARA_FINALIZAR);
  }

  async function gravarFinalizacao(contexto: Contexto, copia: Linha, fim: FinalizacaoDaCopia) {
    if (await publicada(contexto, copia)) return marcar(contexto, copia, "pronta", null);
    if (fim.resultado === "esperar")
      return agendarTrabalho(contexto, copia, TIPO_PARA_FINALIZAR, ESPERA_DA_FINALIZACAO_MS);
    const codigo = fim.resultado === "recusada" ? fim.codigo : "nao_encontrado";
    const revogada = async () =>
      (await fontes?.autorizar(contexto, alvoDe(copia))) !== copia.generation;
    const motivo: MotivoDaFalhaDaCopia =
      codigo === "aceite_pendente"
        ? "aceite_pendente"
        : codigo === "limite_arquivos_conta_nova"
          ? "cota_conta_nova"
          : codigo === "envio_cancelado" || codigo === "nao_encontrado"
            ? "cancelada"
            : codigo === "imagem_grande"
              ? "arquivo_grande"
              : codigo === "invalido"
                ? (await revogada())
                  ? "acesso_revogado"
                  : "conteudo_invalido"
                : "origem_indisponivel";
    await compensar(contexto, copia, motivo);
  }

  const daCopia = (tipo: string) => tipo === TIPO_DA_COPIA || tipo === TIPO_PARA_FINALIZAR;
  const trabalho: TrabalhoDaCopia | null =
    fontes === null
      ? null
      : {
          async preparar({ tipo, id }, ler) {
            if (tipo === TIPO_DA_COPIA) return baixar(id, ler);
            const copia = await ler((contexto) => lerCopia(contexto, id));
            if (copia?.status !== "copiando") return { tipo: "nada" };
            const titular = await ler(async (contexto) => contexto.titular);
            const fim = await fontes.finalizar(titular, {
              id: copia.object_id,
              version_id: copia.version_id,
              operation_id: copia.final_operation_id,
            });
            return { tipo: "finalizada", fim };
          },
          async gravar(contexto, { id }, acoes, preparado) {
            if (preparado.tipo === "nada") return;
            // A ordem é sempre o contador do titular e depois a linha da cópia.
            await drive.travarDrive(contexto);
            const copia = await lerCopia(contexto, id, true);
            if (copia?.status !== "copiando") return;
            if (preparado.tipo === "finalizada")
              await gravarFinalizacao(contexto, copia, preparado.fim);
            else await gravarDownload(contexto, copia, acoes, preparado);
          },
          async desistir(contexto, { tipo, id }) {
            if (!daCopia(tipo)) return;
            await drive.travarDrive(contexto);
            const copia = await lerCopia(contexto, id, true);
            if (copia?.status === "copiando")
              await compensar(contexto, copia, "origem_indisponivel");
          },
        };

  /** Só recusa: a versão de uma cópia não se publica depois de revogada ou desistida. */
  const conferirPublicacao = async ({
    banco,
    titular,
    versao,
  }: {
    banco: Contexto["banco"];
    titular: Id;
    objeto: Id;
    versao: Id;
  }) => {
    const { rows } = await sql<Linha>`SELECT * FROM drive_copies
      WHERE owner_id = ${titular} AND version_id = ${versao}`.execute(banco);
    const copia = rows[0];
    if (!copia) return true;
    return (
      copia.status === "copiando" &&
      (await fontes?.autorizar({ banco, titular }, alvoDe(copia))) === copia.generation
    );
  };

  return {
    daCopia,
    copiarDoGoogle,
    cancelarCopiaDoGoogle,
    consultas,
    trabalho,
    ...(fontes && { conferirPublicacao }),
  };
}

export const inventarioDeCopias: DeclaracaoDeTabela = {
  tabela: "public.drive_copies",
  colunas: {
    owner_id: "identificacao",
    id: "tecnico",
    version: "tecnico",
    connection_id: "tecnico",
    item_id: "tecnico",
    generation: "tecnico",
    source_version: "tecnico",
    format: "tecnico",
    parent_id: "tecnico",
    name: "texto",
    object_id: "tecnico",
    version_id: "tecnico",
    final_operation_id: "tecnico",
    status: "tecnico",
    reason: "tecnico",
    refused_at: "tecnico",
    created_at: "tecnico",
    changed_at: "tecnico",
    changed_channel: "tecnico",
  },
  guarda:
    "O pedido de cópia de um arquivo do Google Drive: o nome do arquivo, a conta e o formato escolhidos, o andamento e o motivo de uma falha.",
  para: "Fazer a cópia que você pediu e dizer se ela ficou pronta.",
  prazo: "Até trinta dias depois de terminar, na limpeza diária, ou até você excluir a conta.",
  recebe: ["hospedagem", "banco"],
};

export const copiasNaExportacao = parteDaContaPorId(
  "copias-do-google-drive",
  ({ banco, titular }) =>
    banco
      .selectFrom("drive_copies")
      .select([
        "id",
        "connection_id",
        "format",
        "name",
        "status",
        "reason",
        "object_id",
        "created_at",
        "changed_at",
        "changed_channel",
      ])
      .where("owner_id", "=", titular),
  "id",
  {
    data: "created_at",
    leitura: {
      titulo: "Cópias pedidas do Google Drive",
      arquivo: "copias-do-google-drive",
      omitir: ["connection_id", "object_id"],
      campos: {
        name: { rotulo: "Nome do arquivo" },
        format: {
          rotulo: "Formato pedido",
          codigos: ["pdf", "editavel", "original"],
          valores: { pdf: "PDF", editavel: "Editável", original: "Como está no Google Drive" },
        },
        status: {
          rotulo: "Situação",
          codigos: ["copiando", "pronta", "falhou"],
          valores: { copiando: "Copiando", pronta: "Pronta", falhou: "Falhou" },
        },
        reason: {
          rotulo: "Motivo da falha",
          codigos: MOTIVOS_DA_COPIA,
          valores: {
            origem_indisponivel: "O Google Drive não respondeu",
            origem_mudou: "O arquivo mudou durante a cópia",
            acesso_revogado: "O acesso à conta foi retirado",
            download_proibido: "O dono não permite baixar",
            formato_indisponivel: "Formato indisponível",
            exportacao_grande: "Exportação acima de 10 MB",
            arquivo_grande: "Arquivo acima do limite",
            destino_indisponivel: "A pasta de destino não estava disponível",
            conteudo_invalido: "O conteúdo não passou na conferência",
            aceite_pendente: "Os termos aguardavam o seu aceite",
            cota_conta_nova: "O limite de arquivos da conta nova foi atingido",
            sem_acesso: "A conta não tinha acesso ao arquivo",
            nome_longo: "O nome do arquivo passa de 255 caracteres",
            cancelada: "Cópia cancelada",
          },
        },
        created_at: { rotulo: "Pedida em", formato: "instante" },
        changed_at: { rotulo: "Alterada em", formato: "instante" },
        changed_channel: {
          rotulo: "Canal da alteração",
          codigos: CANAIS,
          valores: {
            web: "Navegador",
            mac: "App do Mac",
            timbro: "Timbro",
            assistente: "Assistente",
            agente: "Agente",
            trabalho: "Trabalho em segundo plano",
          },
        },
      },
    },
  },
);
