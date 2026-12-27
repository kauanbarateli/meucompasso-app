/**
 * O que a fila do Mac tem à espera da pessoa: campos em conflito e texto de tarefa excluída em
 * outro lugar. Só lê a visão do motor; quem decide é a escolha dela.
 */
import type { OutroLado, Visao } from "@app/sync/motor";
import type { Campos, Valor } from "@app/sync/protocolo";

export interface CampoEmConflito {
  campo: string;
  meu: Valor;
  meuMomento: string;
  outro: Valor;
  /** Quando o outro lado mudou, se o serviço disse. */
  outroMomento: string | null;
}

export interface ConflitoDeTarefa {
  id: string;
  titulo: string;
  /** A primeira operação parada, que a escolha substitui. */
  operacao: string;
  /** O outro lado como o cartão o mostra, e que a escolha devolve ao motor. */
  visto: OutroLado | null;
  campos: CampoEmConflito[];
}

export interface RascunhoDeTarefa {
  id: string;
  /** Só o que a pessoa escreveu: os demais campos foram embora com a exclusão. */
  escrito: Campos;
  momento: string;
}

const PARADAS = new Set(["conflito", "corrigir", "atencao", "conferir", "defeito"]);

export function escolhasDaFila(visao: Visao): {
  conflitos: ConflitoDeTarefa[];
  rascunhos: RascunhoDeTarefa[];
} {
  const porRegistro = Map.groupBy(visao.pendencias, ({ entityId }) => entityId);
  const conflitos: ConflitoDeTarefa[] = [];
  const rascunhos: RascunhoDeTarefa[] = [];
  for (const [id, pendencias] of porRegistro) {
    const guardadas = pendencias.filter(({ estado }) => estado === "rascunho");
    if (guardadas.length) {
      rascunhos.push({
        id,
        escrito: Object.fromEntries(
          guardadas.flatMap(({ changes }) =>
            Object.entries(changes).map(([campo, { next }]) => [campo, next]),
          ),
        ),
        momento: guardadas
          .map(({ criadaEm }) => criadaEm)
          .sort()
          .at(-1) as string,
      });
    }
    // Só a primeira parada se resolve; o que vem depois vai junto com ela.
    const primeira = pendencias.find(({ estado }) => PARADAS.has(estado));
    if (primeira?.estado !== "conflito" || !primeira.recibo) continue;
    const minhas = pendencias.filter(
      ({ estado }) => estado !== "rascunho" && estado !== "recebido",
    );
    const campos = primeira.recibo.conflicts.flatMap(({ field, current }) => {
      // O que vale para "neste Mac" é a última vontade, mesmo escrita depois do conflito.
      const ultima = minhas.findLast(({ changes }) => Object.hasOwn(changes, field));
      const meu = ultima?.changes[field]?.next;
      if (!ultima || meu === undefined) return [];
      const outro = primeira.atual?.fields[field] ?? current ?? null;
      return [
        {
          campo: field,
          meu,
          meuMomento: ultima.criadaEm,
          outro,
          outroMomento: primeira.recibo?.last_change?.at ?? null,
        },
      ];
    });
    if (!campos.length) continue;
    const titulo =
      visao.registros.find((registro) => registro.entity_id === id)?.fields.title ??
      primeira.atual?.fields.title;
    conflitos.push({
      id,
      titulo: typeof titulo === "string" ? titulo : "Tarefa sem título",
      operacao: primeira.operationId,
      visto: primeira.atual,
      campos,
    });
  }
  return { conflitos, rascunhos };
}
