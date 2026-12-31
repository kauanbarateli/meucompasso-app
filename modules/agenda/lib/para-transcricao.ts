import type { Contexto } from "@app/servidor/modulo";

/** As fontes são montadas no aplicativo; a Agenda não conhece a tabela da regra nem a origem. */
export interface FonteDeOcorrenciaParaTranscricao {
  calendarioAutorizado(contexto: Contexto, calendario: string): Promise<boolean>;
  versaoDaOcorrencia(
    contexto: Contexto,
    identificador: { calendario: string; ocorrencia: string },
  ): Promise<string | null>;
}

/** Não devolve título, horário nem dados do evento. Não consulta a escolha de exibição. */
export async function ocorrenciaAutorizadaParaTranscricao(
  contexto: Contexto,
  identificador: { calendario: string; ocorrencia: string },
  fonte: FonteDeOcorrenciaParaTranscricao,
): Promise<{ existe: boolean; versao: string | null }> {
  if (!(await fonte.calendarioAutorizado(contexto, identificador.calendario)))
    return { existe: false, versao: null };
  const versao = await fonte.versaoDaOcorrencia(contexto, identificador);
  return versao === null ? { existe: false, versao: null } : { existe: true, versao };
}
