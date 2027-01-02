import type { NotaLida, NotaNaLista, ResumoDosCadernos, VersoesDaNota } from "../contrato.ts";

/* O que as leituras de `local.ts` recebem, da cópia do titular ou do índice da pasta. */

export interface NotaNoAparelho {
  id: string;
  version: number;
  title: string;
  /** Nulo quando o documento não cabe na cópia: abre com internet. */
  content: string | null;
  first_line: string;
  notebook_id: string | null;
  archived: boolean;
  created_at: string;
  changed_at: string;
}

export interface CadernoNoAparelho {
  id: string;
  version: number;
  name: string;
  created_at: string;
}

/** Um texto que espera escolha: o da cópia, ou o que ainda vai sair daqui. */
export interface VersaoNoAparelho {
  id: string;
  version: number;
  note_id: string;
  title: string;
  content: string | null;
  written_channel: string;
  created_at: string;
}

export interface LinhasDeNotas {
  cadernos: CadernoNoAparelho[];
  notas: NotaNoAparelho[];
  versoes: VersaoNoAparelho[];
}

/** As leituras de `local.ts`, entregues à área dos arquivos. */
export interface Leituras {
  cadernos(linhas: LinhasDeNotas): ResumoDosCadernos;
  notas(
    linhas: LinhasDeNotas,
    filtro?: Record<string, string>,
  ): { items: NotaNaLista[]; mais: boolean };
  nota(linhas: LinhasDeNotas, pedido: { id: string }): NotaLida | null;
  versoesDaNota(linhas: LinhasDeNotas, pedido: { id: string }): VersoesDaNota;
}
