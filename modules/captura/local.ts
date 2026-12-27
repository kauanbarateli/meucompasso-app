/**
 * O que o Mac tem das capturas sem o serviço: só o que foi capturado ou mexido nele e ainda está
 * na fila. A cópia que desce do serviço não traz capturas (ADR 0058).
 */
import type { Visao } from "@app/sync/motor";
import type { Catalogo } from "@app/sync/protocolo";
import type { ResumoDasCapturas } from "./contrato.ts";
import { tituloDoTexto } from "./dominio.ts";

export const catalogoLocalDeCaptura: Catalogo = {
  criarCaptura: { type: "captura", acao: "criar", campos: ["text"] },
  editarCaptura: { type: "captura", acao: "editar" },
  converterCaptura: { type: "captura", acao: "editar" },
  desfazerConversao: { type: "captura", acao: "editar" },
  excluirCaptura: { type: "captura", acao: "excluir" },
  restaurarCaptura: { type: "captura", acao: "editar" },
};

export interface CapturaNoAparelho {
  id: string;
  version: number;
  text: string;
  created_at: string;
  archived: boolean;
  destino: { type: string; id: string; title: string } | null;
}

/** O livro leva o título que a pessoa escreveu; a tarefa tira o dela do texto. */
function tituloDoDestino(campos: unknown, texto: string): string {
  if (typeof campos === "string") {
    try {
      const { title } = JSON.parse(campos) as { title?: unknown };
      if (typeof title === "string" && title) return title;
    } catch {
      // Sem os campos legíveis, o título sai do texto.
    }
  }
  return tituloDoTexto(texto, 200).titulo;
}

/** As capturas da fila, da mais nova para a mais antiga. Sem o texto, o item fica de fora. */
export function capturasDoMotor({ registros, pendencias }: Visao): CapturaNoAparelho[] {
  return registros
    .flatMap(({ entity_id, type, fields }) => {
      if (type !== "captura" || typeof fields.text !== "string") return [];
      const dela = pendencias.filter((pendencia) => pendencia.entityId === entity_id);
      // A versão do recibo, quando há; antes dele, cada operação soma uma.
      const version = dela.reduce((atual, pendencia) => pendencia.recibo?.version ?? atual + 1, 0);
      const { destination_type: tipo, destination_id: id } = fields;
      return [
        {
          id: entity_id,
          version: Math.max(1, version),
          text: fields.text,
          created_at: dela[0]?.criadaEm ?? new Date(0).toISOString(),
          archived: fields.archived === true,
          destino:
            typeof tipo === "string" && typeof id === "string"
              ? { type: tipo, id, title: tituloDoDestino(fields.destination_fields, fields.text) }
              : null,
        },
      ];
    })
    .sort((uma, outra) => outra.created_at.localeCompare(uma.created_at));
}

const lida = ({ id, version, text, created_at }: CapturaNoAparelho) => ({
  id,
  version,
  text,
  created_at,
});

export function capturas(itens: readonly CapturaNoAparelho[]): ResumoDasCapturas {
  const soltas = itens.filter((item) => !item.destino);
  return {
    pendentes: soltas.filter((item) => !item.archived).map(lida),
    arquivadas: soltas.filter((item) => item.archived).map(lida),
    convertidas: itens.flatMap((item) =>
      item.destino ? [{ ...lida(item), destination: item.destino }] : [],
    ),
    mais: false,
    so_deste_aparelho: true,
  };
}

export function contagemDeCapturas(itens: readonly CapturaNoAparelho[]) {
  return { pendentes: itens.filter((item) => !item.destino && !item.archived).length };
}
