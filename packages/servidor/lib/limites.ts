import { LIMITES_DE_ARQUIVOS } from "@app/conectores/armazenamento";

/** Limites de partida da arquitetura, "Segundo plano e integrações". */
const MINUTO = 60_000;

export const LIMITES = {
  arquivos: LIMITES_DE_ARQUIVOS,
  posseMs: 5 * MINUTO,
  /**
   * Depois disso uma chamada não toma nenhum trabalho novo. A rota `/api/trabalhos` vive além
   * disto (`maxDuration`) o bastante para o trabalho mais demorado tomado no fim, a finalização
   * de um arquivo, e mais 15 s: senão ele morreria no meio. Conta do começo da visita.
   */
  reposicaoMs: 1.25 * MINUTO,
  /** A transação que grava é interrompida antes de a pessoa desistir de esperar, aos 5 s. */
  gravarMs: 3_000,
  tentativas: 8,
  /** Espera depois de cada tentativa que falhou, da primeira à sétima. */
  esperasMs: [1, 5, 15, 30, 60, 180, 360].map((minutos) => minutos * MINUTO),
  porModulo: 5,
  porConta: 1,
  /**
   * No módulo cujo trabalho chama serviço de fora, quantas das vagas uma pessoa toma quando
   * outra também espera, para o serviço mudo de uma não parar as demais. Sozinha, toma até
   * uma a menos que o módulo, e a que sobra é de quem chegar.
   */
  porPessoa: 2,
  porPessoaSozinha: 4,
  concluidosDias: 30,
  comFalhaDias: 90,
  recibosDias: 90,
  diarioDias: 90,
  /** Além do prazo, antes de apagar. */
  folgaDias: 1,
  /** De quanto em quanto a limpeza passa. */
  limpezaACadaDias: 1,
  /** A partir das 7h UTC, por quantos minutos a limpeza do dia pode começar. */
  limpezaJanelaMinutos: 30,
  /** Registros que um comando pode mudar depois de gravar o seu (ADR 0138). */
  efeitosPorComando: 10_000,
  /** Linhas por comando, cada um na própria transação, na limpeza das tabelas de identidade. */
  loteDaLimpeza: 1_000,
} as const;

/**
 * Quanto um registro pode durar de fato: o corte, a folga e a espera até a limpeza passar, que
 * no pior caso é um ciclo mais a janela em que ela pode começar. Em dias inteiros, para cima.
 */
export const prazoCumprido = (corteEmDias: number) =>
  corteEmDias +
  LIMITES.folgaDias +
  Math.ceil(LIMITES.limpezaACadaDias + LIMITES.limpezaJanelaMinutos / (24 * 60));
