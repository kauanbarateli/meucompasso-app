/** Regras puras da operação externa. Nenhuma chama o relógio: o instante entra por parâmetro. */
import {
  diaCivilDe,
  type Fuso,
  type Instante,
  instante,
  paredeDe,
  somarDias,
} from "@app/base/tempo";

const MINUTO = 60_000;

export const LIMITES_DE_OPERACAO = {
  /** A proposta, e a confirmação dela, valem 10 minutos. */
  validadeMs: 10 * MINUTO,
  /** Quanto se espera pelo provedor antes de dar a resposta por perdida. */
  chamadaMs: MINUTO / 2,
  /**
   * Entre gravar "em andamento" e enviar. Quem passa disso não envia: o processo pode ter
   * congelado, e a operação já pode ter outro dono.
   */
  inicioMs: MINUTO / 6,
  /**
   * Depois da chamada, por quanto tempo ainda pode haver alguém esperando por ela. Cobre o
   * registro do desfecho, e é menor que a posse do trabalho.
   */
  folgaDaChamadaMs: 1.5 * MINUTO,
  /**
   * Espera entre uma conferência e a seguinte. A primeira é logo, e por isso são no máximo
   * uma a mais que esta lista.
   */
  esperasDaConferenciaMs: [1, 5, 15, 60].map((minutos) => minutos * MINUTO),
  /** Proposta em que ninguém mexeu é cancelada, e o texto sai. */
  propostaDias: 30,
  /** Histórico, sem conteúdo. */
  historicoDias: 90,
} as const;

export const propostaVenceu = (propostaEm: Instante, agora: Instante) =>
  Date.parse(agora) - Date.parse(propostaEm) > LIMITES_DE_OPERACAO.validadeMs;

export const noPrazoDeInicio = (gravadaEm: Instante, agora: Instante) =>
  Date.parse(agora) - Date.parse(gravadaEm) <= LIMITES_DE_OPERACAO.inicioMs;

export interface Envio {
  /** A operação, relida com a linha travada. */
  linha: { status: string; revision: number; proposed_at: Date; called_at: Date | null };
  /** A revisão que este executor leu. */
  revisao: number;
  /** Quando ele próprio gravou "em andamento". Nulo: ainda vai gravar. */
  gravadaEm: Instante | null;
  /** Quando vence a posse do trabalho, se ela ainda for dele. Nulo: já não é. */
  posseVenceEm: Instante | null;
  /** Pelo relógio do banco. */
  agora: Instante;
  chamadaMs: number;
}

/**
 * Quem pode enviar, e quando (ADR 0027). A mesma regra vale para gravar "em andamento" e, depois,
 * para chamar o provedor. Nulo: pode. `operacao`: já não é o que este executor leu. `posse`: o
 * trabalho é de outro, ou não dura o bastante. `prazo`: passou a hora.
 */
export function impedimentoDoEnvio(envio: Envio): "operacao" | "posse" | "prazo" | null {
  const { linha, revisao, gravadaEm, posseVenceEm, agora, chamadaMs } = envio;
  const comoLeu =
    gravadaEm === null
      ? linha.status === "confirmed"
      : linha.status === "executing" && linha.called_at?.getTime() === Date.parse(gravadaEm);
  if (!comoLeu || linha.revision !== revisao) return "operacao";
  const sobra = posseVenceEm === null ? -1 : Date.parse(posseVenceEm) - Date.parse(agora);
  if (sobra < LIMITES_DE_OPERACAO.inicioMs + chamadaMs) return "posse";
  const noPrazo =
    gravadaEm === null
      ? !propostaVenceu(linha.proposed_at.toISOString() as Instante, agora)
      : noPrazoDeInicio(gravadaEm, agora);
  return noPrazo ? null : "prazo";
}

/**
 * Até quando a chamada gravada agora poderá ter efeito: o prazo de início, a chamada inteira e o
 * que o conector declara depois dela. Sem limite declarado, para sempre. É a única soma: vai para
 * a linha, e quem vem depois lê de lá.
 */
export const fimDoEfeito = (gravadaEm: Instante, gravaAteMs: number | null, chamadaMs: number) =>
  gravaAteMs === null
    ? "infinity"
    : new Date(
        Date.parse(gravadaEm) + LIMITES_DE_OPERACAO.inicioMs + chamadaMs + gravaAteMs,
      ).toISOString();

/**
 * Não achar o efeito só prova que nada mudou quando a origem já não pode gravar: a conferência
 * tem de ter sido feita depois do fim gravado na linha. `ate` em milissegundos; infinito, sem
 * limite; nulo, sem registro, e nos dois a ausência não prova.
 */
export const ausenciaProva = (ate: number | null, conferidaEm: Instante) =>
  ate !== null && Date.parse(conferidaEm) > ate;

/**
 * O que vem depois de "a partir", no fuso da pessoa: "das 14:30" hoje; em outro dia, "de amanhã,
 * às 00:30" ou "de 18/03, às 00:30". Arredonda para cima, para nunca prometer antes.
 */
export function horaParaDizer(desde: Instante, agora: Instante, fusoDaConta: Fuso) {
  const cheio = instante(new Date(Math.ceil(Date.parse(desde) / MINUTO) * MINUTO).toISOString());
  const [dia, hora] = [diaCivilDe(cheio, fusoDaConta), paredeDe(cheio, fusoDaConta).slice(11)];
  const hoje = diaCivilDe(agora, fusoDaConta);
  if (dia === hoje) return `das ${hora}`;
  const qual = dia === somarDias(hoje, 1) ? "amanhã" : `${dia.slice(8)}/${dia.slice(5, 7)}`;
  return `de ${qual}, às ${hora}`;
}

/**
 * Quanto esperar pela próxima conferência, depois de `feitas`. Nulo: acabaram. A última espera
 * pelo que falta do prazo de gravação, para ainda poder provar.
 */
export function esperaDaConferencia(feitas: number, faltaDoPrazoMs: number): number | null {
  const { esperasDaConferenciaMs: esperas } = LIMITES_DE_OPERACAO;
  const espera = esperas[feitas - 1];
  if (espera === undefined) return null;
  return feitas === esperas.length ? Math.max(espera, faltaDoPrazoMs) : espera;
}
