/**
 * Referências externas de projetos: o nome só é consultado na origem, nunca guardado. O banco diz
 * se a conta ainda consulta o arquivo, e o nome vem depois, sem transação aberta.
 */
import type { Id } from "@app/base/identificadores";
import { linkDoArquivoDoGoogle } from "@app/conectores/google/drive";
import type { Contexto, Ler, RegistroVinculado, TipoVinculavel } from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import { geracaoDoConteudo } from "./conteudo.ts";
import {
  type AcessoRecusado,
  acessoEmDia,
  chamarODrive,
  esperaPedida,
  renovarRecusado,
} from "./drive-na-origem.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { CONSULTAR_DRIVE, GOOGLE } from "./google-constantes.ts";
import { lerConexao } from "./linhas.ts";
import { lerCredencial, type Provedor } from "./provedor.ts";

const resposta = z.discriminatedUnion("situacao", [
  z.object({ situacao: z.literal("indisponivel") }),
  z.object({
    situacao: z.literal("disponivel"),
    arquivo: z.object({
      id: z.string().min(1),
      nome: z.string().min(1),
      tipo: z.string(),
      pasta: z.boolean(),
      link: z.string().url(),
    }),
  }),
]);
type Referencia = { id: Id; connection_id: Id | null; external_id: string };
/** Diz qual conta usar, sem guardar o endereço: ligada, o rótulo dela; solta, só o pedido. */
const semAcesso = (rotulo?: string): RegistroVinculado => ({
  indisponivel: "sem_acesso",
  orientacao: rotulo
    ? `Escolhido com a conta ${rotulo}`
    : "Conecte a conta Google usada para escolher este arquivo",
});
/** O que se mostra enquanto a origem não disse o nome. */
const SEM_NOME = "Arquivo do Google Drive";
const PARALELAS = 8;

async function referencias({ banco, titular }: Contexto, ids: readonly Id[]) {
  const { rows } =
    await sql<Referencia>`SELECT id, connection_id, external_id FROM google_drive_items
      WHERE owner_id = ${titular}::uuid AND id = ANY(${[...ids]}::uuid[])`.execute(banco);
  return rows;
}

/** A conta do item: o rótulo, e a geração quando ela ainda consulta o Drive. */
async function contaDoItem(contexto: Contexto, conexao: Id) {
  const conta = await lerConexao(contexto, conexao);
  // Desde o clique em desconectar, o endereço dela não aparece mais.
  if (conta?.servico !== GOOGLE || conta.situacao === "desconectada") return null;
  const geracao = await geracaoDoConteudo(contexto, { conexao, permissao: CONSULTAR_DRIVE });
  return { rotulo: conta.rotulo, geracao };
}

export function arquivoGoogleVinculavel(
  fontes: FontesDoModulo,
): TipoVinculavel & Required<Pick<TipoVinculavel, "lerNaOrigem">> {
  async function ler(
    contexto: Contexto,
    ids: readonly Id[],
  ): Promise<ReadonlyMap<Id, RegistroVinculado>> {
    const resultado = new Map<Id, RegistroVinculado>();
    if (!ids.length) return resultado;
    const alcanca = Boolean(fontes.provedores.get(GOOGLE)?.lerArquivoDrive);
    for (const item of await referencias(contexto, ids)) {
      const conta = item.connection_id ? await contaDoItem(contexto, item.connection_id) : null;
      resultado.set(
        item.id,
        alcanca && conta && conta.geracao !== null
          ? {
              titulo: SEM_NOME,
              situacao: conta.rotulo,
              destino: linkDoArquivoDoGoogle(item.external_id),
            }
          : semAcesso(conta?.rotulo),
      );
    }
    return resultado;
  }

  /** O que dá para chamar: os itens cuja conta consulta o Drive e tem acesso guardado. */
  async function reservar(contexto: Contexto, ids: readonly Id[]) {
    const itens = await referencias(contexto, ids);
    const contas = new Map<Id, { rotulo: string; geracao: number; acesso: string }>();
    const rotulos = new Map<Id, string>();
    for (const conexao of new Set(itens.flatMap((item) => item.connection_id ?? []))) {
      const conta = await contaDoItem(contexto, conexao);
      if (!conta) continue;
      const { rotulo, geracao } = conta;
      rotulos.set(conexao, rotulo);
      if (geracao === null) continue;
      try {
        const credencial = await lerCredencial(fontes.segredos, contexto, conexao);
        if (credencial) contas.set(conexao, { rotulo, geracao, acesso: credencial.acesso });
      } catch {
        /* Uma credencial ilegível não expõe o nome. */
      }
    }
    return { itens, contas, rotulos };
  }

  /** Pergunta os nomes à origem, algumas chamadas por vez e todas dentro de um prazo só. */
  async function perguntar(
    provedor: Provedor,
    { itens, contas }: Awaited<ReturnType<typeof reservar>>,
  ) {
    const fila = itens.flatMap((item) => {
      const conexao = item.connection_id;
      const conta = conexao && contas.get(conexao);
      return conexao && conta ? [{ item, conexao, conta }] : [];
    });
    // Com o Google mudo, a espera não cresce com a lista.
    const prazo = AbortSignal.timeout(fontes.prazoMs);
    const vencido = new Promise<void>((ok) =>
      prazo.addEventListener("abort", () => ok(), { once: true }),
    );
    const lidos = new Map<Id, { conexao: Id; registro: RegistroVinculado }>();
    const recusadas = new Map<Id, AcessoRecusado>();
    const respondidos = new Set<Id>();
    let espera = false;
    let proximo = 0;
    async function atender() {
      while (!prazo.aborted && !espera) {
        const pedido = fila[proximo++];
        if (!pedido) return;
        const { item, conexao, conta } = pedido;
        if (recusadas.has(conexao)) continue;
        const chamada = await chamarODrive(
          provedor,
          "ler_arquivo_drive",
          fontes,
          async (sinal) =>
            provedor.lerArquivoDrive?.(
              conta.acesso,
              item.external_id,
              AbortSignal.any([sinal, prazo]),
            ),
          resposta,
        );
        if (chamada.recusada)
          recusadas.set(conexao, { geracao: conta.geracao, acesso: conta.acesso });
        espera ||= chamada.espera;
        const { lido } = chamada;
        if (lido) respondidos.add(item.id);
        if (
          lido?.situacao === "disponivel" &&
          !lido.arquivo.pasta &&
          lido.arquivo.id === item.external_id
        )
          lidos.set(item.id, {
            conexao,
            registro: {
              titulo: lido.arquivo.nome,
              situacao: conta.rotulo,
              destino: lido.arquivo.link,
            },
          });
      }
    }
    await Promise.race([
      Promise.all(Array.from({ length: Math.min(PARALELAS, fila.length) }, atender)),
      vencido,
    ]);
    const semResposta = fila.flatMap(({ item }) => (respondidos.has(item.id) ? [] : [item.id]));
    return { lidos: [...lidos], recusadas: [...recusadas], semResposta, espera };
  }

  async function lerNaOrigem(
    lerDoBanco: Ler,
    gravar: Ler,
    ids: readonly Id[],
  ): Promise<ReadonlyMap<Id, RegistroVinculado>> {
    const resultado = new Map<Id, RegistroVinculado>();
    if (!ids.length) return resultado;
    const citados = await lerDoBanco((contexto) => referencias(contexto, ids));
    for (const conexao of new Set(citados.flatMap((item) => item.connection_id ?? [])))
      await acessoEmDia(fontes, lerDoBanco, gravar, conexao);
    const reserva = await lerDoBanco((contexto) => reservar(contexto, ids));
    for (const item of reserva.itens)
      resultado.set(
        item.id,
        semAcesso(item.connection_id ? reserva.rotulos.get(item.connection_id) : undefined),
      );
    const provedor = fontes.provedores.get(GOOGLE);
    if (!provedor?.lerArquivoDrive || !reserva.contas.size) return resultado;
    try {
      await fontes.exigirConector?.(GOOGLE);
    } catch {
      return resultado;
    }
    const { lidos, recusadas, semResposta, espera } = await perguntar(provedor, reserva);
    for (const [conexao, usado] of recusadas) await renovarRecusado(fontes, gravar, conexao, usado);
    if (espera) throw esperaPedida();
    for (const id of semResposta) {
      const atual = resultado.get(id);
      if (atual && "indisponivel" in atual) resultado.set(id, { ...atual, semResposta: true });
    }
    // O nome só vale se a autorização ainda é a mesma de antes da chamada.
    await lerDoBanco(async (contexto) => {
      for (const [id, { conexao, registro }] of lidos) {
        const atual = await contaDoItem(contexto, conexao);
        if (atual && atual.geracao === reserva.contas.get(conexao)?.geracao)
          resultado.set(id, registro);
      }
    });
    return resultado;
  }

  return {
    tipo: "arquivo_google",
    titulo: "Arquivos do Google Drive",
    icone: "arquivo",
    ler,
    lerNaOrigem,
    async listar(contexto, limite) {
      const { rows } = await sql<{
        id: Id;
      }>`SELECT id FROM google_drive_items WHERE owner_id = ${contexto.titular}::uuid ORDER BY changed_at DESC, id LIMIT ${limite}`.execute(
        contexto.banco,
      );
      const mapa = await ler(
        contexto,
        rows.map((item) => item.id),
      );
      return rows.flatMap(({ id }) => {
        const dado = mapa.get(id);
        return dado && !("indisponivel" in dado)
          ? [{ id, titulo: dado.titulo, situacao: dado.situacao }]
          : [];
      });
    },
  };
}
