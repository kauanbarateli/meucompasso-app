import type { Contexto } from "@app/servidor/modulo";

/** Porta da Agenda: a escolha de visualização não concede permissão de transcrição. */
export interface FonteDeOcorrenciasDeTranscricao {
  calendarios(contexto: Contexto): Promise<readonly { id: string; nome: string }[]>;
  ocorrencias(
    contexto: Contexto,
    intervalo: { desde: string; ate: string; calendarios: readonly string[] },
  ): Promise<readonly OcorrenciaDoCalendario[]>;
  ocorrencia(
    contexto: Contexto,
    identificador: { calendario: string; ocorrencia: string; desde: string; ate: string },
  ): Promise<{ existe: boolean; versao: string | null }>;
}

/** A chave da ocorrência representa o início original, mesmo quando ela é movida. */
export interface OcorrenciaDoCalendario {
  calendario: string;
  ocorrencia: string;
  versao: string;
  titulo: string;
  inicio: string;
  fim: string;
}
