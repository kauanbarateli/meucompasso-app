/** As regras de série, filme e situação, sem banco nem tela. */

export const SITUACOES = ["quero_ver", "em_andamento", "concluido", "abandonado"] as const;
export type Situacao = (typeof SITUACOES)[number];

/** Os motivos de recusa são também os códigos do recibo. */
export const MOTIVOS = {
  confirmarVolta: "confirmar_volta",
  minutoAcima: "minuto_acima_da_duracao",
  episodioAcima: "episodio_fora_da_temporada",
  temporadaInexistente: "temporada_nao_cadastrada",
  duracaoMenor: "duracao_menor_que_o_visto",
  temporadaMenor: "temporada_menor_que_o_visto",
} as const;

export interface Recusa {
  motivo: (typeof MOTIVOS)[keyof typeof MOTIVOS];
  mensagem: string;
}

export interface Episodio {
  temporada: number;
  episodio: number;
}

/**
 * A escolha da pessoa vale até ela registrar progresso depois: aí a obra volta a estar em
 * andamento, e desfazer o registro devolve a escolha sem gravar nada.
 */
export function situacaoDaObra({
  escolhida,
  escolhidaEm,
  progressoEm,
  concluida = false,
}: {
  escolhida: Situacao | null;
  escolhidaEm: string | null;
  progressoEm: string | null;
  concluida?: boolean;
}): Situacao {
  if (escolhida && (!progressoEm || (escolhidaEm ?? "") >= progressoEm)) return escolhida;
  if (concluida) return "concluido";
  return progressoEm ? "em_andamento" : "quero_ver";
}

/**
 * `vistos` é quantos episódios da temporada já foram vistos. O próximo passa para a temporada
 * seguinte quando a atual acaba; concluir a série nunca acontece sozinho.
 */
export function posicaoNaSerie(temporadas: readonly (number | null)[], ultimo: Episodio | null) {
  const temporada = ultimo?.temporada ?? 1;
  const vistos = ultimo?.episodio ?? 0;
  const total = temporadas[temporada - 1] ?? null;
  const temporadaConcluida = total !== null && vistos >= total;
  const proximo: Episodio | null = !temporadaConcluida
    ? { temporada, episodio: vistos + 1 }
    : temporada < temporadas.length
      ? { temporada: temporada + 1, episodio: 1 }
      : null;
  return {
    temporada,
    vistos,
    total,
    percentual: total === null ? null : Math.min(100, (vistos / total) * 100),
    temporadaConcluida,
    proximo,
  };
}

export function recusaDoEpisodio({
  temporadas,
  destino,
  anterior,
  confirmouVolta,
}: {
  temporadas: readonly (number | null)[];
  destino: Episodio;
  anterior: Episodio | null;
  confirmouVolta: boolean;
}): Recusa | null {
  if (destino.temporada > temporadas.length) {
    return {
      motivo: MOTIVOS.temporadaInexistente,
      mensagem: "Essa temporada ainda não foi cadastrada.",
    };
  }
  const total = temporadas[destino.temporada - 1] ?? null;
  if (total !== null && destino.episodio > total) {
    return {
      motivo: MOTIVOS.episodioAcima,
      mensagem: `A ${destino.temporada}ª temporada tem ${total} ${total === 1 ? "episódio" : "episódios"}.`,
    };
  }
  const voltou =
    anterior !== null &&
    (destino.temporada - anterior.temporada || destino.episodio - anterior.episodio) < 0;
  if (voltou && !confirmouVolta) {
    return { motivo: MOTIVOS.confirmarVolta, mensagem: "Confirme que deseja voltar." };
  }
  return null;
}

export function recusaDoMinuto({
  duracao,
  minuto,
  anterior,
  confirmouVolta,
}: {
  duracao: number;
  minuto: number;
  anterior: number | null;
  confirmouVolta: boolean;
}): Recusa | null {
  if (minuto > duracao) {
    return {
      motivo: MOTIVOS.minutoAcima,
      mensagem: "O minuto não pode passar da duração do filme.",
    };
  }
  if (anterior !== null && minuto < anterior && !confirmouVolta) {
    return { motivo: MOTIVOS.confirmarVolta, mensagem: "Confirme que deseja voltar." };
  }
  return null;
}

/** Mudar a duração ou as temporadas nunca passa por cima do que já foi visto. */
export function recusaDaNovaMedida({
  temporadas,
  duracao,
  vistos,
}: {
  temporadas?: readonly (number | null)[] | undefined;
  duracao?: number | undefined;
  vistos: readonly { temporada: number | null; episodio: number | null; minuto: number | null }[];
}): Recusa | null {
  for (const visto of vistos) {
    if (duracao !== undefined && visto.minuto !== null && visto.minuto > duracao) {
      return {
        motivo: MOTIVOS.duracaoMenor,
        mensagem: "A duração não pode ficar menor que o minuto já visto.",
      };
    }
    if (temporadas === undefined || visto.temporada === null || visto.episodio === null) continue;
    const total = temporadas[visto.temporada - 1];
    if (total === undefined || (total !== null && visto.episodio > total)) {
      return {
        motivo: MOTIVOS.temporadaMenor,
        mensagem: "As temporadas não podem ficar menores que o que já foi visto.",
      };
    }
  }
  return null;
}
