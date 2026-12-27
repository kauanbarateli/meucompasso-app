/** O formato de uma versão de texto, à parte para as versões não dependerem do registro. */
export type Documento = "privacidade" | "termos";

export interface VersaoDeTexto {
  documento: Documento;
  numero: number;
  /** Dia civil em que passou a valer. */
  data: string;
  /** Se quem aceitou uma versão anterior precisa aceitar esta. */
  pedeNovoAceite: boolean;
  /** Falso só depois da revisão jurídica. Daí em diante o texto não muda. */
  rascunho: boolean;
  /** Campos editoriais que precisam ser preenchidos antes de publicar. Não aparecem na página. */
  pendenciasDePublicacao?: readonly string[];
  titulo: string;
  secoes: readonly {
    titulo: string;
    paragrafos?: readonly string[];
    /** Um dado guardado: o nome em destaque, com o motivo e o prazo embaixo. */
    dados?: readonly { nome: string; paraQue: string; prazo: string }[];
    itens?: readonly string[];
  }[];
}
