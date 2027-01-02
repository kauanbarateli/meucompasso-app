/**
 * O que o Mac tem das capturas sem o serviço: só o que foi capturado ou mexido nele e ainda está
 * na fila. A cópia que desce do serviço não traz capturas (ADR 0058).
 */
import type { Instante } from "@app/base/tempo";
import type {
  AreaLocal,
  CamposDaArea,
  ComandoJunto,
  ComandoLocal,
  ConsultaLocal,
  EntidadeLocal,
  EscritaDaArea,
  Impedimento,
  LeituraDaArea,
  Momento,
  Validador,
} from "@app/sync/area";
import { deCopiaRefeita, type RegistroLocal, type Visao } from "@app/sync/motor";
import type { Catalogo } from "@app/sync/protocolo";
import {
  CODIGOS,
  conversao,
  desfazimento,
  edicaoDeCaptura,
  LIMITES,
  listaPedida,
  novaCaptura,
  origemPedida,
  type ResumoDasCapturas,
  restauracaoDeCaptura,
  semEntrada,
} from "./contrato.ts";
import { tituloDoTexto } from "./dominio.ts";

/** Os comandos montados, para quem está fora do módulo. */
export {
  CONSULTAS_NO_MAC,
  converter,
  criar,
  desfazerConversao,
  editar,
  esvaziarExcluidas,
  excluir,
  restaurar,
} from "./lib/comandos.ts";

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

/*
 * No app local: o banco é do aparelho, sem conta, fila de envio nem prazo. O restante deste
 * arquivo é do app que fala com o serviço; daqui para baixo, só do app local.
 */

const TIPO = "captura";
const ARQUIVADAS_MOSTRADAS = 50;
const CONVERTIDAS_MOSTRADAS = 20;
/** Excluídas apagadas por gravação: a ponte recusa mensagem grande. */
const CAPTURAS_POR_LOTE = 2000;

const INDISPONIVEL: Impedimento = {
  code: CODIGOS.destinoIndisponivel,
  message: "Este destino não está disponível.",
};
const SEM_DESFAZER: Impedimento = {
  code: CODIGOS.destinoIndisponivel,
  message: "Esta conversão não se desfaz por aqui. Exclua o que foi criado no lugar dele.",
};
export const DESTINO_MUDOU = "O que a captura virou já mudou ou foi excluído. Nada foi desfeito.";

/** Quem monta o app entrega um por destino: a captura não conhece nenhum. */
export interface DestinoNoApp {
  /** O que o destino pede além do texto. */
  campos: Validador<CamposDaArea>;
  /** Área que mora no banco: o comando dela entra na mesma gravação da captura. */
  criar?(id: string, campos: CamposDaArea, texto: string): ComandoJunto;
  /** Área de arquivos: quem monta o app cria antes, e aqui só se confere que existe. */
  existe?(leitura: LeituraDaArea, id: string): boolean;
  desfazer?(id: string): ComandoJunto;
  /** Por que o desfazer não vale mais: o destino já não está como nasceu. */
  impedeDesfazer?(leitura: LeituraDaArea, id: string, momento: Momento): string | null;
  /** O título do que ainda existe; o que falta foi excluído. */
  titulos(leitura: LeituraDaArea, ids: readonly string[]): ReadonlyMap<string, string>;
}

interface Guardada {
  text: string;
  archived: boolean;
  destination_type: string | null;
  destination_id: string | null;
  converted_at: string | null;
  deleted_at: string | null;
  created_at: string;
  changed_at: string;
  changed_channel: string;
}

const guardada = (registro: RegistroLocal) => registro.fields as unknown as Guardada;

const gravar = (escrita: EscritaDaArea, id: string, version: number, campos: Guardada) =>
  escrita.gravar({
    type: TIPO,
    entity_id: id,
    version,
    fields: campos as unknown as RegistroLocal["fields"],
  });

const todas = (leitura: LeituraDaArea) =>
  leitura.registros(TIPO).map((registro) => ({
    id: registro.entity_id,
    version: registro.version,
    ...guardada(registro),
  }));

const vivas = (leitura: LeituraDaArea) =>
  todas(leitura).filter(({ deleted_at }) => deleted_at === null);

const naTela = ({ id, version, text, created_at }: ReturnType<typeof todas>[number]) => ({
  id,
  version,
  text,
  created_at,
});

const novasPrimeiro = (
  uma: { created_at: string; id: string },
  outra: { created_at: string; id: string },
) => outra.created_at.localeCompare(uma.created_at) || outra.id.localeCompare(uma.id);

/** Muda uma captura que a pergunta anterior já leu. */
function mudar(
  escrita: EscritaDaArea,
  id: string,
  version: number,
  mudanca: (antes: Guardada) => Partial<Guardada>,
) {
  const registro = escrita.registro(TIPO, id);
  if (!registro) throw new Error("Captura ausente durante a gravação.");
  const antes = guardada(registro);
  gravar(escrita, id, version, { ...antes, ...mudanca(antes) });
}

const entidade: EntidadeLocal = {
  tipo: TIPO,
  ler(leitura, id) {
    const registro = leitura.registro(TIPO, id);
    if (!registro) return null;
    const { text, archived, destination_type, destination_id, ...captura } = guardada(registro);
    if (captura.deleted_at !== null) return null;
    return {
      versao: registro.version,
      campos: { text, archived, destination_type, destination_id, destination_fields: null },
      alteradoEm: captura.changed_at as Instante,
      canal: captura.changed_channel,
    };
  },
  inserir(escrita, id, { versao, campos, agora, canal }) {
    gravar(escrita, id, versao, {
      text: campos.text as string,
      archived: false,
      destination_type: null,
      destination_id: null,
      converted_at: null,
      deleted_at: null,
      created_at: agora,
      changed_at: agora,
      changed_channel: canal,
    });
  },
  atualizar(escrita, id, { versao, campos, agora, canal }) {
    // O que o destino pediu já foi para ele: não se guarda.
    const { destination_fields: _, ...mudancas } = campos;
    mudar(escrita, id, versao, (antes) => {
      const depois = { ...antes, ...(mudancas as Partial<Guardada>) };
      return {
        ...depois,
        converted_at: depois.destination_type === null ? null : (antes.converted_at ?? agora),
        changed_at: agora,
        changed_channel: canal,
      };
    });
  },
  remover(escrita, id, { versao, agora, canal }) {
    mudar(escrita, id, versao, () => ({
      deleted_at: agora,
      changed_at: agora,
      changed_channel: canal,
    }));
  },
};

/** Restaurar é o único comando que enxerga a excluída. */
const entidadeParaRestaurar: EntidadeLocal = {
  ...entidade,
  ler(leitura, id) {
    const registro = leitura.registro(TIPO, id);
    if (!registro) return null;
    const { deleted_at, changed_at, changed_channel } = guardada(registro);
    return {
      versao: registro.version,
      campos: { deleted: deleted_at !== null },
      alteradoEm: changed_at as Instante,
      canal: changed_channel,
    };
  },
  atualizar(escrita, id, { versao, agora, canal }) {
    mudar(escrita, id, versao, () => ({
      deleted_at: null,
      changed_at: agora,
      changed_channel: canal,
    }));
  },
};

type Destinos = Readonly<Record<string, DestinoNoApp>>;

/** O tipo vem do pedido: só vale o que quem monta o app entregou. */
const destinoDe = (destinos: Destinos, tipo: unknown) =>
  typeof tipo === "string" && Object.hasOwn(destinos, tipo) ? destinos[tipo] : undefined;

function camposDoDestino(destino: DestinoNoApp, texto: unknown): CamposDaArea | null {
  let cru: unknown;
  try {
    cru = JSON.parse(texto as string);
  } catch {
    return null;
  }
  const lido = destino.campos.safeParse(cru);
  return lido.success ? lido.data : null;
}

function comandosDaCaptura(destinos: Destinos): Record<string, ComandoLocal> {
  const sigilosos = ["text", "destination_fields"];
  return {
    criarCaptura: { operacao: "criar", entidade, campos: novaCaptura, sigilosos },
    editarCaptura: {
      operacao: "editar",
      entidade,
      campos: edicaoDeCaptura,
      sigilosos,
      impedimento(leitura, id) {
        const registro = leitura.registro(TIPO, id);
        return registro && guardada(registro).destination_id !== null
          ? { code: CODIGOS.jaConvertida, message: "Esta captura já foi convertida." }
          : null;
      },
    },
    converterCaptura: {
      operacao: "editar",
      entidade,
      campos: conversao,
      sigilosos,
      // Converter de novo responde aplicado e não cria nada.
      jaCumprido: (atual) => atual.campos.destination_id !== null,
      // O que se cria antes, num arquivo, leva o texto que a pessoa via.
      exigeVersaoVista: (campos) =>
        destinoDe(destinos, campos.destination_type)?.existe !== undefined,
      impedimento(leitura, _id, campos) {
        const destino = destinoDe(destinos, campos.destination_type);
        if (!destino) return INDISPONIVEL;
        if (!camposDoDestino(destino, campos.destination_fields))
          return { code: "invalido", message: "Confira os campos do destino." };
        return destino.existe && !destino.existe(leitura, campos.destination_id as string)
          ? INDISPONIVEL
          : null;
      },
      junto(leitura, id, campos) {
        const destino = destinoDe(destinos, campos.destination_type);
        const pedidos = destino && camposDoDestino(destino, campos.destination_fields);
        const registro = leitura.registro(TIPO, id);
        return destino?.criar && pedidos && registro
          ? [destino.criar(campos.destination_id as string, pedidos, guardada(registro).text)]
          : [];
      },
    },
    desfazerConversao: {
      operacao: "editar",
      entidade,
      campos: desfazimento,
      jaCumprido: (atual) => atual.campos.destination_id === null,
      impedimento(leitura, id, _campos, momento) {
        const registro = leitura.registro(TIPO, id);
        const { destination_type, destination_id } = registro ? guardada(registro) : {};
        const destino = destinoDe(destinos, destination_type);
        if (!destino || !destination_id) return INDISPONIVEL;
        const mudou = (message: string) => ({ code: CODIGOS.destinoMudou, message });
        if (destino.existe)
          return destino.existe(leitura, destination_id) ? mudou(DESTINO_MUDOU) : null;
        if (!destino.desfazer) return SEM_DESFAZER;
        const motivo = destino.impedeDesfazer?.(leitura, destination_id, momento);
        return motivo ? mudou(motivo) : null;
      },
      junto(leitura, id) {
        const registro = leitura.registro(TIPO, id);
        const { destination_type, destination_id } = registro ? guardada(registro) : {};
        const desfazer = destinoDe(destinos, destination_type)?.desfazer;
        return desfazer && destination_id ? [desfazer(destination_id)] : [];
      },
    },
    excluirCaptura: { operacao: "excluir", entidade },
    restaurarCaptura: {
      operacao: "editar",
      entidade: entidadeParaRestaurar,
      campos: restauracaoDeCaptura,
      jaCumprido: (atual) => atual.campos.deleted === false,
    },
    /** Apaga de verdade, sem volta, só o que já está excluído. */
    esvaziarCapturasExcluidas: {
      operacao: "esvaziar",
      entidade,
      esvaziar(escrita, { agora }) {
        const excluidas = todas(escrita).filter(
          ({ deleted_at }) => deleted_at !== null && deleted_at <= agora,
        );
        for (const { id } of excluidas.slice(0, CAPTURAS_POR_LOTE)) escrita.apagar(TIPO, id);
        return excluidas.length > CAPTURAS_POR_LOTE;
      },
    },
  };
}

/** As convertidas com o título do que viraram, lido uma vez por tipo de destino. */
function comDestino(
  leitura: LeituraDaArea,
  destinos: Destinos,
  convertidas: ReturnType<typeof todas>,
) {
  const titulos = new Map(
    [...Map.groupBy(convertidas, ({ destination_type }) => destination_type ?? "")].map(
      ([tipo, doTipo]) => [
        tipo,
        destinoDe(destinos, tipo)?.titulos(
          leitura,
          doTipo.map(({ destination_id }) => destination_id as string),
        ),
      ],
    ),
  );
  return convertidas.map((captura) => {
    const type = captura.destination_type as string;
    const id = captura.destination_id as string;
    const title = titulos.get(type)?.get(id) ?? null;
    return { ...naTela(captura), destination: { type, id, title } };
  });
}

function consultasDaCaptura(destinos: Destinos): Record<string, ConsultaLocal> {
  const capturas: ConsultaLocal<{ id?: string | undefined; antes?: string | undefined }> = {
    entrada: listaPedida,
    carregar(leitura, { id, antes }) {
      const escolhidas = vivas(leitura).filter((captura) => !id || captura.id === id);
      const marco = antes ? leitura.registro(TIPO, antes) : undefined;
      let pendentes = escolhidas
        .filter(({ destination_id, archived }) => destination_id === null && !archived)
        .sort(novasPrimeiro);
      if (antes) {
        const de = marco && { id: antes, created_at: guardada(marco).created_at };
        pendentes = de ? pendentes.filter((captura) => novasPrimeiro(de, captura) < 0) : [];
      }
      // As outras listas vêm só na primeira página.
      const resto = antes ? [] : escolhidas;
      return {
        pendentes: pendentes.slice(0, LIMITES.lista).map(naTela),
        arquivadas: resto
          .filter(({ destination_id, archived }) => destination_id === null && archived)
          .sort(novasPrimeiro)
          .slice(0, ARQUIVADAS_MOSTRADAS)
          .map(naTela),
        convertidas: comDestino(
          leitura,
          destinos,
          resto
            .filter(({ destination_id }) => destination_id !== null)
            .sort(
              (uma, outra) =>
                (outra.converted_at ?? "").localeCompare(uma.converted_at ?? "") ||
                outra.id.localeCompare(uma.id),
            )
            .slice(0, CONVERTIDAS_MOSTRADAS),
        ),
        mais: pendentes.length > LIMITES.lista,
      };
    },
    montar: (listas) => listas,
  };
  const contagem: ConsultaLocal = {
    entrada: semEntrada,
    carregar: (leitura) => ({
      pendentes: vivas(leitura).filter(
        ({ destination_id, archived }) => destination_id === null && !archived,
      ).length,
    }),
    montar: (total) => total,
  };
  const origem: ConsultaLocal<{ id: string }> = {
    entrada: origemPedida,
    carregar(leitura, { id }) {
      const captura = vivas(leitura).find(({ destination_id }) => destination_id === id);
      return {
        captura: captura
          ? { id: captura.id, text: captura.text, created_at: captura.created_at }
          : null,
      };
    },
    montar: (lida) => lida,
  };
  const excluidas: ConsultaLocal = {
    entrada: semEntrada,
    carregar(leitura) {
      const items = todas(leitura)
        .flatMap((captura) =>
          captura.deleted_at === null
            ? []
            : [{ ...naTela(captura), deleted_at: captura.deleted_at }],
        )
        .sort((a, b) => b.deleted_at.localeCompare(a.deleted_at) || b.id.localeCompare(a.id));
      return { items: items.slice(0, LIMITES.lista), mais: items.length > LIMITES.lista };
    },
    montar: (lidas) => lidas,
  };
  return {
    capturas,
    contagemDeCapturas: contagem,
    capturaDeOrigem: origem,
    capturasExcluidas: excluidas,
  } as Record<string, ConsultaLocal>;
}

export function montarAreaDeCaptura(destinos: Destinos): AreaLocal {
  return { consultas: consultasDaCaptura(destinos), comandos: comandosDaCaptura(destinos) };
}
