/**
 * O outro lado de um texto de captura em conflito. O recibo não traz o texto, que é sigiloso, e a
 * cópia deste Mac não traz capturas: quem sabe é o serviço.
 */
import { respostaCapturas } from "@app/captura/contrato";
import {
  criarOperacao,
  type FontesDaOperacao,
  type PortaDeDados,
  type Recibo,
} from "@app/cliente/dados";

export interface TextoNoServico {
  version: number;
  text: string;
}

export interface CapturasNoServico {
  /** Nulo quando a captura não está mais lá. */
  ler(id: string): Promise<TextoNoServico | null>;
  gravarTexto(id: string, visto: TextoNoServico, texto: string): Promise<Recibo>;
}

export function capturasNoServico(
  dados: Pick<PortaDeDados, "consultar" | "enviar">,
  fontes: FontesDaOperacao,
): CapturasNoServico {
  return {
    async ler(id) {
      const lida = respostaCapturas.parse(await dados.consultar("capturas", { id }));
      const achada = [...lida.pendentes, ...lida.arquivadas, ...lida.convertidas].find(
        (item) => item.id === id,
      );
      return achada ? { version: achada.version, text: achada.text } : null;
    },
    gravarTexto(id, visto, texto) {
      const comando = {
        command: "editarCaptura",
        entity_id: id,
        observed_version: visto.version,
        changes: { text: { seen: visto.text, next: texto } },
      };
      return dados.enviar(criarOperacao(comando, fontes));
    },
  };
}
