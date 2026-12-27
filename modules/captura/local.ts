/**
 * O que o Mac tem das capturas sem o serviço: só o que foi capturado ou mexido nele e ainda está
 * na fila. A cópia que desce do serviço não traz capturas (ADR 0058).
 */
import { deCopiaRefeita, type Visao } from "@app/sync/motor";
import type { Catalogo } from "@app/sync/protocolo";
import type { ResumoDasCapturas } from "./contrato.ts";
import { tituloDoTexto } from "./dominio.ts";

export const catalogoLocalDeCaptura: Catalogo = {
  criarCaptura: { type: "captura", acao: "criar", campos: ["text"] },
  editarCaptura: { type: "captura", acao: "editar" },
  converterCaptura: {
    type: "captura",
    acao: "editar",
    semGravar:
      "Esta captura já tinha sido convertida, em outro aparelho ou numa tentativa anterior. O que está abaixo não foi gravado: confira antes de refazer.",
  },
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
  /** Título nulo: o que ela virou foi excluído. */
  destino: { type: string; id: string; title: string | null } | null;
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

/** O serviço já respondeu que não: sozinha, a operação não sai mais. */
const RECUSADAS = new Set(["conflito", "corrigir", "atencao", "defeito"]);

export const ehDeCaptura = (comando: string) => Object.hasOwn(catalogoLocalDeCaptura, comando);

/** Uma captura com envio que só anda com a pessoa. */
export interface CapturaPresa {
  id: string;
  /** A operação recusada que segura a fila; nula quando só resta texto guardado. */
  operacao: string | null;
  /** O texto mudou aqui e no outro aparelho. */
  emConflito: boolean;
  motivo: string | null;
  /** O que a pessoa escreveu e o serviço não levou. */
  texto: string | null;
  momento: string;
  /** A conversão foi dada por feita, e o que ela informou não foi gravado. */
  naoGravada?: boolean;
  /** O que ela informou ao escolher o destino. */
  destino: { tipo: string; campos: Record<string, string | number | null> } | null;
  outroMomento: string | null;
}

function camposInformados(texto: unknown): Record<string, string | number | null> {
  if (typeof texto !== "string") return {};
  try {
    return JSON.parse(texto) as Record<string, string | number | null>;
  } catch {
    return {};
  }
}

const COPIA_REFEITA =
  "A cópia deste Mac foi refeita antes do envio. Copie o texto e confira a captura.";

export function presasDoMotor({ pendencias }: Visao): CapturaPresa[] {
  const deCaptura = pendencias.filter(({ command }) => ehDeCaptura(command));
  return [...Map.groupBy(deCaptura, ({ entityId }) => entityId)].flatMap(([id, todas]) => {
    const porSair = todas.filter(({ estado }) => estado !== "recebido");
    const presa = porSair.find((p) => RECUSADAS.has(p.estado) || deCopiaRefeita(p));
    const guardada = porSair.find(({ estado }) => estado === "rascunho");
    const primeira = presa ?? guardada;
    if (!primeira) return [];
    const texto = porSair.findLast(({ changes }) => typeof changes.text?.next === "string");
    const conversao = porSair.findLast(({ command }) => command === "converterCaptura");
    const tipo = conversao?.changes.destination_type?.next;
    return [
      {
        id,
        operacao: presa?.operationId ?? null,
        emConflito: presa?.estado === "conflito" && typeof presa.changes.text?.next === "string",
        motivo:
          presa?.recibo?.message ??
          presa?.recusa?.message ??
          (presa && deCopiaRefeita(presa) ? COPIA_REFEITA : null),
        texto: (texto?.changes.text?.next as string | undefined) ?? null,
        momento: (texto ?? primeira).criadaEm,
        ...(presa?.recusa?.code === "sem_gravar" && { naoGravada: true }),
        destino:
          typeof tipo === "string"
            ? { tipo, campos: camposInformados(conversao?.changes.destination_fields?.next) }
            : null,
        outroMomento: presa?.recibo?.last_change?.at ?? null,
      },
    ];
  });
}

/** O que só existe na fila como edição: a captura nasceu no serviço, e o texto novo está aqui. */
function editadasSemRegistro({ registros, pendencias }: Visao): CapturaNoAparelho[] {
  const comRegistro = new Set(registros.map(({ entity_id }) => entity_id));
  const soEditadas = pendencias.filter(
    ({ command, entityId, estado, changes }) =>
      ehDeCaptura(command) &&
      estado !== "recebido" &&
      !comRegistro.has(entityId) &&
      typeof changes.text?.next === "string",
  );
  return [...Map.groupBy(soEditadas, ({ entityId }) => entityId)].map(([id, todas]) => {
    const ultima = todas.at(-1) as (typeof todas)[number];
    return {
      id,
      version: Math.max(1, ultima.recibo?.version ?? 1),
      text: ultima.changes.text?.next as string,
      created_at: (todas[0] as (typeof todas)[number]).criadaEm,
      archived: false,
      destino: null,
    };
  });
}

/** As capturas da fila, da mais nova para a mais antiga. Sem o texto, o item fica de fora. */
export function capturasDoMotor(visao: Visao): CapturaNoAparelho[] {
  const { registros, pendencias } = visao;
  return registros
    .flatMap(({ entity_id, type, fields }): CapturaNoAparelho[] => {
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
    .concat(editadasSemRegistro(visao))
    .sort((uma, outra) => outra.created_at.localeCompare(uma.created_at));
}

/** O que ainda vai sair de cada captura. O que vem depois de uma recusa está parado. */
function porSair({ pendencias }: Visao) {
  const deCaptura = pendencias.filter(({ command }) => ehDeCaptura(command));
  return [...Map.groupBy(deCaptura, ({ entityId }) => entityId)].flatMap(([id, todas]) => {
    const parada = todas.findIndex(({ estado }) => RECUSADAS.has(estado));
    const vao = todas
      .slice(0, parada < 0 ? todas.length : parada)
      .filter(({ estado }) => estado === "pendente" || estado === "conferir");
    return vao.length ? [[id, vao] as const] : [];
  });
}

export const haCapturaPorSair = (visao: Visao) => porSair(visao).length > 0;

/**
 * O que está por enviar, por cima do que o serviço respondeu, sem repetir o que já chegou: uma
 * criação cujo recibo se perdeu já está na resposta, e não entra de novo.
 */
export function comAsPorSair(doServico: ResumoDasCapturas, visao: Visao): ResumoDasCapturas {
  const lidas: CapturaNoAparelho[] = [
    ...doServico.pendentes.map((item) => ({ ...item, archived: false, destino: null })),
    ...doServico.arquivadas.map((item) => ({ ...item, archived: true, destino: null })),
    ...doServico.convertidas.map(({ destination, ...item }) => ({
      ...item,
      archived: false,
      destino: destination,
    })),
  ];
  const chegadas = new Map(lidas.map((item) => [item.id, item]));
  const mudadas = new Map<string, CapturaNoAparelho | null>();
  for (const [id, operacoes] of porSair(visao)) {
    const chegada = chegadas.get(id);
    const nasce = operacoes.some(({ command }) => command === "criarCaptura");
    const volta = operacoes.some(({ command }) => command === "restaurarCaptura");
    // Sem estar na resposta nem nascer aqui, é uma captura de outra página: não soma.
    if (!chegada && !nasce && !volta) continue;
    let item: CapturaNoAparelho = chegada ?? {
      id,
      version: 0,
      text: "",
      created_at: (operacoes[0] as (typeof operacoes)[number]).criadaEm,
      archived: false,
      destino: null,
    };
    let excluida = false;
    for (const { command, changes } of operacoes) {
      const antes = item;
      if (command === "criarCaptura" && chegada) continue;
      if (typeof changes.text?.next === "string") item = { ...item, text: changes.text.next };
      if (typeof changes.archived?.next === "boolean") {
        item = { ...item, archived: changes.archived.next };
      }
      const tipo = changes.destination_type?.next;
      const destino = changes.destination_id?.next;
      if (typeof tipo === "string" && typeof destino === "string") {
        const title = tituloDoDestino(changes.destination_fields?.next, item.text);
        item = { ...item, destino: { type: tipo, id: destino, title } };
      }
      if (command === "desfazerConversao") item = { ...item, destino: null };
      if (command === "excluirCaptura") excluida = true;
      if (command === "restaurarCaptura") excluida = false;
      const mudou =
        antes.text !== item.text ||
        antes.archived !== item.archived ||
        antes.destino?.id !== item.destino?.id;
      if (mudou || command === "criarCaptura") item = { ...item, version: item.version + 1 };
    }
    mudadas.set(id, excluida || !item.text ? null : item);
  }

  const lugar = (item: CapturaNoAparelho) =>
    item.destino ? "convertidas" : item.archived ? "arquivadas" : "pendentes";
  /** Quem fica na lista fica no lugar; quem chega a ela vai para o começo. */
  function listaDe(nome: ReturnType<typeof lugar>) {
    const ficam = lidas.flatMap((item) => {
      if (lugar(item) !== nome) return [];
      const mudada = mudadas.get(item.id);
      if (mudada === undefined) return [item];
      return mudada && lugar(mudada) === nome ? [mudada] : [];
    });
    const entram = [...mudadas.values()].filter(
      (item): item is CapturaNoAparelho =>
        item !== null &&
        lugar(item) === nome &&
        (!chegadas.has(item.id) || lugar(chegadas.get(item.id) as CapturaNoAparelho) !== nome),
    );
    return [...entram.reverse(), ...ficam];
  }

  return {
    pendentes: listaDe("pendentes").map(lida),
    arquivadas: listaDe("arquivadas").map(lida),
    convertidas: listaDe("convertidas").flatMap((item) =>
      item.destino ? [{ ...lida(item), destination: item.destino }] : [],
    ),
    mais: doServico.mais,
  };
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
