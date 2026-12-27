/**
 * Levanta o banco e os arquivos de um ponto, o banco em uma base nova. O serviço só consegue conectar depois de tudo
 * aplicado: até lá, a base é só de quem restaura.
 *
 * O banco e a idade do ponto são conferidos antes da montagem. Os arquivos são conferidos
 * com a lista final de exclusões, antes de o serviço poder conectar.
 */
import type pg from "pg";
import { type Armazem, ObjetoIlegivel } from "./armazem.ts";
import {
  type ArmazenamentoDaCopia,
  conferirReferencias,
  type DivergenciasDeArquivos,
  faltasNoDestino,
  type ReferenciasDeArquivos,
  type ResultadoDosArquivos,
  reporArquivos,
} from "./arquivos.ts";
import { refazerIndiceDaBusca } from "./busca.ts";
import { ACESSOS_DESCARTADOS_NA_RESTAURACAO, identificador } from "./catalogo.ts";
import { diagnosticarBanco } from "./diagnostico.ts";
import {
  type Exclusao,
  type ListaDeExclusoes,
  ListaDeExclusoesIlegivel,
  lerExclusoes,
  reaplicar,
} from "./exclusoes.ts";
import { montar } from "./montagem.ts";
import {
  conferirPonto,
  integroAnterior,
  lerPonto,
  numeroDoUltimoPonto,
  numerosDosPontos,
  type Ponto,
  recusaDaCabecaAtrasada,
} from "./ponto.ts";
import type { Servidor } from "./servidor.ts";

/** A perda máxima de dados aceita (P25). */
export const IDADE_MAXIMA_MINUTOS = 60;

export class CopiaRecusada extends Error {}

export interface Restauracao {
  ponto: number;
  cobertoAte: string;
  idadeMinutos: number;
  duracaoMs: number;
  exclusoesReaplicadas: number;
  exclusoesSemEfeito: number;
  arquivos: ResultadoDosArquivos;
  /** As linhas de outros módulos que apontam para arquivo, conferidas depois das exclusões. */
  referencias: ReferenciasDeArquivos;
  /** Avisos já vencidos que não vão sair por e-mail outra vez. */
  correiosCalados: number;
  /** Banco: montar o ponto. Liberação: exclusões, arquivos e o que vem antes de abrir. */
  etapasMs: { banco: number; liberacao: number };
  /** O que quem restaura tem de saber e de contar às pessoas. */
  avisos: string[];
}

const tabelaExiste = async (conexao: pg.Client, tabela: string) =>
  (await conexao.query("SELECT to_regclass($1) IS NOT NULL AS existe", [tabela])).rows[0]?.existe;

/**
 * O que já venceu pode ter saído por e-mail antes da falha, e o ponto não sabe. O aviso continua
 * na central; só o e-mail dele não é pedido outra vez. Ponto anterior ao canal não tem a coluna.
 */
async function calarCorreiosVencidos(conexao: pg.Client, agora: Date) {
  const { rowCount: temCanal } = await conexao.query(
    `SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'notices' AND column_name = 'email_requested'`,
  );
  if (!temCanal) return 0;
  const { rowCount } = await conexao.query(
    `UPDATE public.notices AS n SET email_pending = false, email_requested = true
      WHERE coalesce(n.snoozed_until, n.due_at) <= $1
        AND (n.email_pending OR (n.rang_at IS NULL AND NOT n.canceled AND NOT n.email_requested
             AND EXISTS (SELECT 1 FROM public.notice_types p WHERE p.owner_id = n.owner_id
                           AND p.item_type = n.item_type AND p.email_enabled)))`,
    [agora],
  );
  return rowCount ?? 0;
}

/** Reaplica a lista, repõe os arquivos, derruba os acessos e só então deixa o serviço conectar. */
async function liberar<T>(
  destino: Servidor,
  armazem: Armazem,
  excluidas: ListaDeExclusoes,
  agora: Date,
  arquivos: (conexao: pg.Client, exclusoes: Exclusao[]) => Promise<T>,
) {
  const conexao = await destino.administrar();
  try {
    return await armazem.sobTrava("exclusoes", async () => {
      const atual = lerExclusoesConfirmadas(armazem);
      const anteriores = excluidas.exclusoes.length;
      if ((excluidas.resumos.at(-1) ?? null) !== (atual.resumos[anteriores - 1] ?? null)) {
        throw new CopiaRecusada("Recusado: a lista de exclusões mudou durante a restauração.");
      }
      const exclusoes = await reaplicar(conexao, atual.exclusoes);
      // O que a reaplicação apagou por fora dos comandos ainda está nas palavras do índice.
      if (await tabelaExiste(conexao, "public.search_entries")) {
        await refazerIndiceDaBusca(conexao, agora);
      }
      const repostos = await arquivos(conexao, atual.exclusoes);
      const tabelasDeAcesso = ACESSOS_DESCARTADOS_NA_RESTAURACAO.map((tabela) =>
        tabela.split(".").map(identificador).join("."),
      );
      const { rows: acessosPresentes } = await conexao.query<{ tabela: string }>(
        "SELECT tabela FROM unnest($1::text[]) AS tabela WHERE to_regclass(tabela) IS NOT NULL",
        [tabelasDeAcesso],
      );
      // Uma cópia anterior à criação de uma tabela não tem acessos dela para descartar.
      for (const { tabela } of acessosPresentes) {
        await conexao.query(`DELETE FROM ${tabela}`);
      }
      // Um trabalho confirmado pode ter saído depois do ponto. A pessoa precisa conferir.
      await conexao.query(
        "UPDATE external_operations SET proposed_at = proposed_at - interval '1 day' WHERE status = 'confirmed'",
      );
      const calados = await calarCorreiosVencidos(conexao, agora);
      // O ponto volta atrás no diário. Com época nova, o aplicativo refaz a cópia local em vez de
      // pular ou repetir mudanças.
      if (await tabelaExiste(conexao, "sync_meta.journal_epoch")) {
        await conexao.query("UPDATE sync_meta.journal_epoch SET epoch = gen_random_uuid()");
      }
      // A origem restaurada ainda não tem acervo próprio nem episódio ativo.
      await conexao.query(
        "UPDATE recovery.copy_control SET configured = false, protection_enabled = false",
      );
      await conexao.query("UPDATE recovery.copy_episodes SET active = false");
      // A base restaurada começa uma história nova: a primeira cópia dela é completa.
      await conexao.query("TRUNCATE recovery.changes, recovery.state");
      const conferida = lerExclusoesConfirmadas(armazem);
      if (
        conferida.resumos.length !== atual.resumos.length ||
        conferida.resumos.at(-1) !== atual.resumos.at(-1)
      ) {
        throw new CopiaRecusada("Recusado: a lista de exclusões mudou antes da liberação.");
      }
      await conexao.query(
        `GRANT CONNECT ON DATABASE ${identificador(destino.base)} TO app_service`,
      );
      return { repostos, exclusoes, calados };
    });
  } finally {
    await conexao.end();
  }
}

function lerExclusoesConfirmadas(armazem: Armazem) {
  try {
    return lerExclusoes(armazem);
  } catch (erro) {
    if (!(erro instanceof ListaDeExclusoesIlegivel)) throw erro;
    throw new CopiaRecusada(`Recusado: ${erro.message}`);
  }
}

const minutosDesde = (instante: string, agora: Date) =>
  Math.ceil((agora.getTime() - Date.parse(instante)) / 60_000);

function pontoPublicado(armazem: Armazem) {
  try {
    const numero = numeroDoUltimoPonto(armazem);
    if (numero !== null) return numero;
  } catch (erro) {
    if (!(erro instanceof ObjetoIlegivel)) throw erro;
    throw new CopiaRecusada(`Recusado: ${erro.message}. Peça um ponto pelo número.`);
  }
  throw new CopiaRecusada("Não há cabeceira de pontos publicada. Peça um ponto pelo número.");
}

/** Lê o ponto e tudo o que ele cita. Faltando algo, diz o que ainda serve. */
function pontoInteiro(armazem: Armazem, pedido: number | undefined, agora: Date): Ponto {
  if (numerosDosPontos(armazem).length === 0 && numeroDoUltimoPonto(armazem) === null) {
    throw new CopiaRecusada("Não há ponto de recuperação no destino.");
  }
  if (!armazem.identidade()) {
    throw new CopiaRecusada("Recusado: forneça a identidade da origem guardada fora do acervo.");
  }
  const numero = pedido ?? pontoPublicado(armazem);
  if (pedido === undefined) {
    const recusa = recusaDaCabecaAtrasada(armazem, numero);
    if (recusa) throw new CopiaRecusada(`${recusa} Peça por número o ponto que deseja restaurar.`);
  }
  try {
    const ponto = lerPonto(armazem, numero);
    conferirPonto(armazem, ponto);
    return ponto;
  } catch (erro) {
    if (!(erro instanceof ObjetoIlegivel)) throw erro;
    const resta = integroAnterior(armazem, numero);
    const saida = resta
      ? `O ponto íntegro mais novo antes dele é o ponto ${resta.number}, de ${minutosDesde(resta.covered_until, agora)} minutos: peça por número.`
      : "Não há ponto anterior íntegro.";
    throw new CopiaRecusada(`Recusado o ponto ${numero}. ${erro.message}. ${saida}`);
  }
}

function exigirArquivos(
  ponto: Ponto,
  faltas: DivergenciasDeArquivos,
  aceitarFaltas: boolean,
  orientacao: string,
) {
  if (aceitarFaltas || faltas.linhasSemArquivo === 0) return;
  const porConta = JSON.stringify(faltas.porConta);
  throw new CopiaRecusada(
    `Recusado: no ponto ${ponto.number} há ${faltas.linhasSemArquivo} linha(s) sem arquivo. ` +
      `Divergências por conta: ${porConta}. ${orientacao}`,
  );
}

export async function restaurar({
  armazem,
  destino: obterDestino,
  armazenamento,
  agora,
  ponto: pedido,
  aceitarAtraso,
  aceitarFaltas = false,
}: {
  armazem: Armazem;
  destino: Servidor | (() => Promise<Servidor>);
  /** Onde os arquivos voltam: vazio ou o que sobreviveu. Nada nele é sobrescrito. */
  armazenamento: ArmazenamentoDaCopia;
  agora: () => Date;
  /** Um ponto anterior ao último, pelo número. */
  ponto?: number;
  aceitarAtraso?: string;
  aceitarFaltas?: boolean;
}): Promise<Restauracao> {
  const inicio = performance.now();
  const instanteDaFalha = agora();
  const ponto = pontoInteiro(armazem, pedido, instanteDaFalha);
  const idadeMinutos = minutosDesde(ponto.covered_until, instanteDaFalha);
  const frase = `aceito o ponto ${ponto.number} com ${idadeMinutos} minutos`;
  if (idadeMinutos > IDADE_MAXIMA_MINUTOS && aceitarAtraso !== frase) {
    throw new CopiaRecusada(
      `Recusado: o ponto ${ponto.number} tem ${idadeMinutos} minutos, mais que os ` +
        `${IDADE_MAXIMA_MINUTOS} aceitos. A rotina de cópia parou? Restaurar assim perde o que ` +
        `veio depois. Para seguir, use --aceitar-atraso "${frase}".`,
    );
  }
  const exclusoes = await armazem.sobTrava("exclusoes", () => lerExclusoesConfirmadas(armazem));
  if (exclusoes.nomes.length < ponto.exclusions.length) {
    throw new CopiaRecusada("Recusado: a lista de exclusões é anterior à que o ponto conhecia.");
  }
  type Repostos = { arquivos: ResultadoDosArquivos; referencias: ReferenciasDeArquivos };
  let resultado: Awaited<ReturnType<typeof liberar<Repostos>>>;
  let etapasMs: Restauracao["etapasMs"];
  try {
    const destino = typeof obterDestino === "function" ? await obterDestino() : obterDestino;
    const antesDoBanco = performance.now();
    await montar(armazem, destino, ponto);
    const antesDaLiberacao = performance.now();
    resultado = await liberar(
      destino,
      armazem,
      exclusoes,
      instanteDaFalha,
      async (conexao, finais) => {
        exigirArquivos(
          ponto,
          await faltasNoDestino(conexao, armazem, ponto, finais),
          aceitarFaltas,
          "Peça um ponto anterior, faça uma cópia completa se a origem ainda tiver o conteúdo, " +
            "ou aceite as faltas para seguir.",
        );
        const conferidos = new Set<string>();
        const arquivos = await reporArquivos(conexao, armazem, armazenamento, ponto, conferidos);
        exigirArquivos(
          ponto,
          arquivos,
          aceitarFaltas,
          "Deixe o serviço desligado e recomece em uma base nova com armazenamento íntegro.",
        );
        return { arquivos, referencias: await conferirReferencias(conexao, conferidos) };
      },
    );
    etapasMs = {
      banco: Math.round(antesDaLiberacao - antesDoBanco),
      liberacao: Math.round(performance.now() - antesDaLiberacao),
    };
  } catch (erro) {
    throw diagnosticarBanco(erro, "restaurar");
  }
  return {
    ponto: ponto.number,
    cobertoAte: ponto.covered_until,
    idadeMinutos,
    duracaoMs: Math.round(performance.now() - inicio),
    exclusoesReaplicadas: resultado.exclusoes.reaplicadas,
    exclusoesSemEfeito: resultado.exclusoes.semEfeito,
    arquivos: resultado.repostos.arquivos,
    referencias: resultado.repostos.referencias,
    correiosCalados: resultado.calados,
    etapasMs,
    avisos: [
      "Todas as sessões, tokens e códigos foram derrubados: cada pessoa entra de novo, no " +
        "navegador e em cada aparelho.",
      `Senha e e-mail trocados depois de ${ponto.covered_until} voltaram ao valor antigo: ` +
        "avise quem fez a troca.",
      "A cópia local de cada aparelho é refeita; o que ainda não tinha sido enviado continua lá.",
      ...(resultado.calados
        ? [`${resultado.calados} aviso(s) já vencido(s) não sai(em) de novo por e-mail.`]
        : []),
    ],
  };
}
