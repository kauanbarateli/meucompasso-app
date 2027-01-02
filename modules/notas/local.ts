/**
 * Cadernos e notas sem o serviço: a leitura sobre a cópia do titular, o que ainda vai sair por
 * cima do que o serviço respondeu e o que ficou preso na fila.
 */
import type { LeituraDaArea } from "@app/sync/area";
import { deCopiaRefeita, type Visao } from "@app/sync/motor";
import type { Catalogo } from "@app/sync/protocolo";
import {
  filtroDeNotas,
  LIMITES,
  type NotaLida,
  type NotaNaLista,
  type ResumoDosCadernos,
  TIPO_VINCULAVEL,
  type VersoesDaNota,
  vinculoDaNota,
} from "./contrato.ts";
import { type Documento, lerDocumento, primeiraLinha, textoDoDocumento } from "./dominio.ts";
import { montarArea, notasDoIndice } from "./lib/arquivos.ts";
import type { LinhasDeNotas, NotaNoAparelho, VersaoNoAparelho } from "./lib/linhas.ts";
import type { PortaDeNotas } from "./lib/pasta.ts";

export { leitorDasNotasParaBusca, notasParaBusca } from "./lib/para-a-busca.ts";
export type {
  CadernoNoAparelho,
  LinhasDeNotas,
  NotaNoAparelho,
  VersaoNoAparelho,
} from "./lib/linhas.ts";
export type {
  ArquivoDeNota,
  InventarioDeNotas,
  PastaDeNotas,
  PortaDeNotas,
} from "./lib/pasta.ts";

export const catalogoLocalDeNotas: Catalogo = {
  criarNota: { type: "nota", acao: "criar", campos: ["title", "content", "notebook_id"] },
  salvarNota: { type: "nota", acao: "editar" },
  organizarNota: { type: "nota", acao: "editar" },
  excluirNota: { type: "nota", acao: "excluir" },
  restaurarNota: { type: "nota", acao: "editar" },
  desfazerCriacaoDeNota: { type: "nota", acao: "excluir" },
  criarCaderno: { type: "caderno", acao: "criar", campos: ["name"] },
  renomearCaderno: { type: "caderno", acao: "editar" },
  // Leva o destino das notas, e por isso viaja como edição.
  excluirCaderno: { type: "caderno", acao: "editar" },
  // O texto recusado, com identificador próprio. Escolher é sempre direto no serviço.
  guardarVersaoDaNota: {
    type: "versao_de_nota",
    acao: "criar",
    campos: ["note_id", "title", "content"],
  },
};

export const GUARDAR_VERSAO = "guardarVersaoDaNota";

export const ehDeNota = (comando: string) => Object.hasOwn(catalogoLocalDeNotas, comando);

/** O serviço já respondeu que não: sozinha, a operação não sai mais. */
const RECUSADAS = new Set(["conflito", "corrigir", "atencao", "defeito"]);

/** As notas em arquivos `.md`: a mesma leitura desta porta, sobre a pasta escolhida. */
export const montarAreaDeNotas = (porta: PortaDeNotas) =>
  montarArea(porta, { cadernos, notas, nota, versoesDaNota });

type Pendente = Visao["pendencias"][number];

/**
 * A nota diz à tela o que dela ainda está na fila, inclusive o que foi recusado: sem isso, ela
 * reabriria dizendo "Salvo".
 */
export function comFila(resposta: unknown, { pendencias }: Visao): unknown {
  if (!resposta) return resposta;
  const lida = resposta as NotaLida;
  const dela = pendencias.filter(
    (p) => ehDeNota(p.command) && p.entityId === lida.id && p.estado !== "recebido",
  );
  const ultima = dela.at(-1);
  if (!ultima) return lida;
  const parada = dela.some(
    (p) => RECUSADAS.has(p.estado) || p.estado === "rascunho" || deCopiaRefeita(p),
  );
  return { ...lida, fila: { ultima: ultima.operationId, parada } };
}

/** O que ainda vai sair de cada registro. O que vem depois de uma recusa está parado. */
function porSair({ pendencias }: Visao) {
  // A versão é outro registro: não muda a nota, e entra pela lista de versões.
  const doModulo = pendencias.filter(
    ({ command }) => ehDeNota(command) && command !== GUARDAR_VERSAO,
  );
  return new Map(
    [...Map.groupBy(doModulo, ({ entityId }) => entityId)].flatMap(([id, todas]) => {
      const parada = todas.findIndex(({ estado }) => RECUSADAS.has(estado));
      const vao = todas
        .slice(0, parada < 0 ? todas.length : parada)
        .filter(({ estado }) => estado === "pendente" || estado === "conferir");
      return vao.length ? [[id, vao] as const] : [];
    }),
  );
}

export const haNotaPorSair = (visao: Visao) =>
  porSair(visao).size > 0 || versoesPorSair(visao).length > 0;

const versoesPorSair = ({ pendencias }: Visao) =>
  pendencias.filter(({ command, estado }) => command === GUARDAR_VERSAO && estado !== "recebido");

/**
 * As versões da cópia e as que ainda estão na fila deste Mac. A mesma versão pode ter mais de um
 * envio por sair: vale o último texto.
 */
function versoesDoMotor(visao: Visao): VersaoNoAparelho[] {
  const daCopia = visao.registros.filter(({ type }) => type === "versao_de_nota");
  const conhecidas = new Set(daCopia.map(({ entity_id }) => entity_id));
  const ler = (
    id: string,
    version: number,
    campos: Record<string, unknown>,
    criada: string,
  ): VersaoNoAparelho => ({
    id,
    version: Math.max(1, version),
    note_id: texto(campos.note_id),
    title: texto(campos.title),
    content: typeof campos.content === "string" ? campos.content : null,
    // Sem canal, o texto saiu deste Mac e ainda não voltou na cópia.
    written_channel: texto(campos.written_channel, "mac"),
    created_at: texto(campos.created_at, criada),
  });
  const todas = new Map(
    daCopia.map((r) => [r.entity_id, ler(r.entity_id, r.version, r.fields, "")]),
  );
  for (const { entityId, changes, criadaEm } of versoesPorSair(visao)) {
    const campos = Object.fromEntries(
      Object.entries(changes).map(([campo, { next }]) => [campo, next]),
    );
    const antes = todas.get(entityId);
    // Sobre a que já chegou, só o texto muda.
    todas.set(
      entityId,
      antes && conhecidas.has(entityId)
        ? {
            ...antes,
            title: texto(campos.title, antes.title),
            content: typeof campos.content === "string" ? campos.content : antes.content,
          }
        : ler(entityId, 1, campos, antes?.created_at ?? criadaEm),
    );
  }
  return [...todas.values()];
}

const ESCREVE = new Set(["salvarNota", "criarNota"]);

/**
 * O texto que o serviço recusou porque a nota mudou: o que se escreveu aqui por cima do que a
 * cópia tem. Mover e arquivar na mesma fila vêm junto, para saírem depois. Nulo quando há outra
 * coisa por sair, ou quando o documento não está à mão.
 */
export function textoRecusado(visao: Visao, id: string) {
  const dela = visao.pendencias.filter(
    (p) => ehDeNota(p.command) && p.entityId === id && p.estado !== "recebido",
  );
  const ultima = dela.findLast((p) => ESCREVE.has(p.command));
  if (!ultima || dela.some((p) => !ESCREVE.has(p.command) && p.command !== "organizarNota")) {
    return null;
  }
  const registro = visao.registros.find((r) => r.type === "nota" && r.entity_id === id);
  const escrito = (campo: "title" | "content") => {
    const daFila = dela.findLast((p) => typeof p.changes[campo]?.next === "string");
    return daFila?.changes[campo]?.next ?? registro?.fields[campo];
  };
  const [title, content] = [escrito("title"), escrito("content")];
  return typeof title === "string" && typeof content === "string"
    ? {
        title,
        content,
        operacao: ultima.operationId,
        criadaEm: ultima.criadaEm,
        organizacoes: dela.filter((p) => p.command === "organizarNota"),
        versaoNaCopia: registro?.version ?? null,
      }
    : null;
}

/** A nota mudou antes do envio, ou o que vinha antes na fila não entrou. */
const MUDOU_ANTES = new Set(["versao_antiga", "operacao_anterior_sem_efeito"]);
export const recusaPorMudanca = (codigo: string | null | undefined) =>
  MUDOU_ANTES.has(codigo ?? "");

/** As notas com um texto que a fila levou e o serviço recusou por a nota ter mudado. */
export const notasRecusadas = ({ pendencias }: Visao) => [
  ...new Set(
    pendencias
      .filter(
        (p) =>
          p.command === "salvarNota" && p.estado === "conflito" && recusaPorMudanca(p.recibo?.code),
      )
      .map((p) => p.entityId),
  ),
];

const linhaDe = (conteudo: string, anterior: string) => {
  const lido = lerDocumento(conteudo);
  return "documento" in lido ? primeiraLinha(lido.documento) : anterior;
};

const texto = (valor: unknown, padrao = "") => (typeof valor === "string" ? valor : padrao);

/** A nota com as operações por cima, na ordem. Repetir o que já entrou não muda o resultado. */
function aplicar(
  id: string,
  base: NotaNoAparelho | null,
  operacoes: readonly Pendente[],
): NotaNoAparelho | null {
  let item = base;
  for (const { command, changes, criadaEm, recibo } of operacoes) {
    if (command === "excluirNota" || command === "desfazerCriacaoDeNota") return null;
    if (command === "criarNota") {
      item ??= {
        id,
        version: 0,
        title: "",
        content: null,
        first_line: "",
        notebook_id: null,
        archived: false,
        created_at: criadaEm,
        changed_at: criadaEm,
      };
    }
    if (!item) continue;
    const { title, content, notebook_id, archived } = changes;
    item = {
      ...item,
      version: recibo?.version ?? item.version + 1,
      changed_at: criadaEm,
      ...(typeof title?.next === "string" && { title: title.next }),
      ...(typeof content?.next === "string" && {
        content: content.next,
        first_line: linhaDe(content.next, item.first_line),
      }),
      ...(notebook_id && { notebook_id: (notebook_id.next as string | null) ?? null }),
      ...(typeof archived?.next === "boolean" && { archived: archived.next }),
    };
  }
  return item;
}

/**
 * O texto que ia para uma outra versão já escolhida em outro aparelho: o serviço não grava nela,
 * e ele precisa de um identificador novo. Um por versão, o último texto.
 */
export function versoesRecusadas(visao: Visao) {
  const recusadas = new Map(
    versoesPorSair(visao)
      .filter(({ recibo }) => recibo?.code === "versao_antiga")
      .map(({ entityId }) => [
        entityId,
        versoesPorSair(visao).filter((p) => p.entityId === entityId),
      ]),
  );
  return [...recusadas].flatMap(([versao, dela]) => {
    const ultima = dela.at(-1) as Pendente;
    const { note_id, title, content } = ultima.changes;
    if (typeof content?.next !== "string") return [];
    return [
      {
        versao,
        nota: texto(note_id?.next),
        title: texto(title?.next),
        content: content.next,
        operacao: ultima.operationId,
        criadaEm: ultima.criadaEm,
      },
    ];
  });
}

/** Para onde foram as notas dos cadernos excluídos aqui e ainda não enviados. */
function excluidosAqui(pendencias: readonly Pendente[]) {
  return new Map(
    pendencias
      .filter(({ command, estado }) => command === "excluirCaderno" && estado !== "recebido")
      .map(({ entityId, changes }) => [entityId, texto(changes.notes_to?.next, "quick")]),
  );
}

function mudarDeCaderno(
  nota: NotaNoAparelho,
  excluidos: Map<string, string>,
): NotaNoAparelho | null {
  const destino = nota.notebook_id ? excluidos.get(nota.notebook_id) : undefined;
  if (destino === undefined) return nota;
  if (destino === "trash") return null;
  return { ...nota, notebook_id: destino === "quick" ? null : destino };
}

/** Os cadernos e as notas que este Mac conhece: a cópia com a fila por cima. */
export function notasDoMotor(visao: Visao): LinhasDeNotas {
  const filas = porSair(visao);
  const excluidos = excluidosAqui(visao.pendencias);
  const registros = new Map(
    visao.registros
      .filter(({ type }) => type === "nota")
      .map((registro) => [registro.entity_id, registro]),
  );
  const notas = [...new Set([...registros.keys(), ...filas.keys()])].flatMap((id) => {
    const registro = registros.get(id);
    const dela = filas.get(id) ?? [];
    let base: NotaNoAparelho | null = null;
    if (registro) {
      const { fields, version } = registro;
      const content = typeof fields.content === "string" ? fields.content : null;
      const nascimento = dela[0]?.criadaEm ?? new Date(0).toISOString();
      base = {
        id,
        version,
        title: texto(fields.title),
        content,
        first_line:
          content === null ? texto(fields.first_line) : linhaDe(content, texto(fields.first_line)),
        notebook_id: typeof fields.notebook_id === "string" ? fields.notebook_id : null,
        archived: fields.archived === true,
        created_at: texto(fields.created_at, nascimento),
        changed_at: texto(fields.changed_at, nascimento),
      };
    } else if (!dela.some(({ command }) => command === "criarNota")) {
      // Sem a nota na cópia, uma edição só se lê quando leva o documento inteiro.
      const escrita = dela.findLast(({ changes }) => typeof changes.content?.next === "string");
      if (escrita) {
        base = {
          id,
          version: 0,
          title: "",
          content: null,
          first_line: "",
          notebook_id: null,
          archived: false,
          created_at: escrita.criadaEm,
          changed_at: escrita.criadaEm,
        };
      }
    }
    const nota = aplicar(id, base, dela);
    const noLugar = nota && mudarDeCaderno(nota, excluidos);
    return noLugar ? [{ ...noLugar, version: Math.max(1, noLugar.version) }] : [];
  });
  const cadernos = visao.registros
    .filter(({ type, fields }) => type === "caderno" && fields.deleted !== true)
    .map(({ entity_id, version, fields }) => ({
      id: entity_id,
      version: Math.max(1, version + (filas.get(entity_id)?.length ?? 0)),
      name: texto(fields.name),
      created_at: texto(fields.created_at, filas.get(entity_id)?.[0]?.criadaEm ?? ""),
    }))
    // Os novos, ainda sem data do serviço, ficam no fim, como lá.
    .sort(
      (um, outro) => um.created_at.localeCompare(outro.created_at) || um.id.localeCompare(outro.id),
    );
  return { cadernos, notas, versoes: versoesDoMotor(visao) };
}

const quantas = (versoes: readonly VersaoNoAparelho[], id: string) =>
  versoes.filter(({ note_id }) => note_id === id).length;

function naLista(
  { content: _, created_at: __, ...nota }: NotaNoAparelho,
  { cadernos, versoes }: LinhasDeNotas,
): NotaNaLista {
  const caderno = cadernos.find(({ id }) => id === nota.notebook_id);
  return {
    ...nota,
    notebook_id: caderno?.id ?? null,
    notebook_name: caderno?.name ?? null,
    versoes: quantas(versoes, nota.id),
  };
}

const maisNovaAntes = (uma: NotaNaLista, outra: NotaNaLista) =>
  outra.changed_at.localeCompare(uma.changed_at) || outra.id.localeCompare(uma.id);

export function cadernos(linhas: LinhasDeNotas): ResumoDosCadernos {
  const ativas = linhas.notas.filter(({ archived }) => !archived);
  const contagem = new Map<string | null, number>();
  for (const nota of ativas) {
    const { notebook_id } = naLista(nota, linhas);
    contagem.set(notebook_id, (contagem.get(notebook_id) ?? 0) + 1);
  }
  return {
    items: linhas.cadernos.map(({ id, version, name }) => ({
      id,
      version,
      name,
      total: contagem.get(id) ?? 0,
    })),
    quick_total: contagem.get(null) ?? 0,
    total: ativas.length,
  };
}

export function notas(linhas: LinhasDeNotas, filtro: Record<string, string> = {}) {
  const { notebook, archived } = filtroDeNotas.parse(filtro);
  const items = linhas.notas
    .map((nota) => naLista(nota, linhas))
    .filter(
      (nota) =>
        nota.archived === (archived === "true") &&
        (!notebook || (nota.notebook_id ?? "quick") === notebook),
    )
    .sort(maisNovaAntes);
  return { items: items.slice(0, LIMITES.lista), mais: items.length > LIMITES.lista };
}

export function nota(linhas: LinhasDeNotas, { id }: { id: string }): NotaLida | null {
  const achada = linhas.notas.find((item) => item.id === id);
  if (!achada) return null;
  const { first_line: _, ...campos } = naLista(achada, linhas);
  return { ...campos, content: achada.content, created_at: achada.created_at };
}

export function versoesDaNota(linhas: LinhasDeNotas, { id }: { id: string }): VersoesDaNota {
  const achada = linhas.notas.find((item) => item.id === id);
  if (!achada) return { nota: null, items: [] };
  return {
    nota: {
      id,
      version: achada.version,
      title: achada.title,
      content: achada.content,
      changed_at: achada.changed_at,
      // A cópia não diz em que aparelho a nota foi mudada.
      changed_channel: "",
    },
    items: linhas.versoes
      .filter(({ note_id }) => note_id === id)
      .sort((um, outro) => um.created_at.localeCompare(outro.created_at))
      .map(({ note_id: _, ...versao }) => versao),
  };
}

/**
 * A resposta do serviço com o que ainda está por sair, sem repetir o que já chegou. Uma nota de
 * outra página, que a fila só edita, não entra na lista.
 */
export function comAsPorSair(
  nome: "cadernos" | "notas" | "nota" | "versoesDaNota",
  resposta: unknown,
  visao: Visao,
  parametros: Record<string, string> = {},
): unknown {
  if (!haNotaPorSair(visao)) return resposta;
  const filas = porSair(visao);
  const daqui = notasDoMotor(visao);
  const naCopia = new Set(
    visao.registros.filter(({ type }) => type === "versao_de_nota").map((r) => r.entity_id),
  );
  const novas = versoesPorSair(visao)
    .map(({ entityId }) => entityId)
    .filter((id) => !naCopia.has(id));
  const daFila = daqui.versoes.filter(({ id }) => novas.includes(id));
  // Resposta guardada antes de existirem versões vem sem o campo, e a falta vale zero.
  const somarVersoes = <T extends { id: string; versoes?: number }>(item: T) => ({
    ...item,
    versoes: (item.versoes ?? 0) + quantas(daFila, item.id),
  });

  if (nome === "versoesDaNota") {
    const lidas = resposta as VersoesDaNota;
    const id = parametros.id ?? "";
    const vistas = new Set(lidas.items.map((item) => item.id));
    const aqui = versoesDaNota(daqui, { id }).items.filter(
      (item) => novas.includes(item.id) && !vistas.has(item.id),
    );
    return { ...lidas, items: [...lidas.items, ...aqui] };
  }

  if (nome === "cadernos") {
    const lidos = resposta as ResumoDosCadernos;
    const nomes = new Map(daqui.cadernos.map((caderno) => [caderno.id, caderno]));
    const excluidos = excluidosAqui(visao.pendencias);
    const conhecidos = new Set(lidos.items.map(({ id }) => id));
    return {
      ...lidos,
      items: [
        ...lidos.items
          .filter(({ id }) => !excluidos.has(id))
          .map((item) =>
            filas.has(item.id) ? { ...item, name: nomes.get(item.id)?.name ?? item.name } : item,
          ),
        ...daqui.cadernos
          .filter(({ id }) => filas.has(id) && !conhecidos.has(id))
          .map(({ id, version, name }) => ({ id, version, name, total: 0 })),
      ],
    };
  }

  if (nome === "nota") {
    const id = parametros.id ?? "";
    const dela = filas.get(id);
    if (!dela) return resposta && somarVersoes(resposta as NotaLida);
    if (!resposta) return nota(daqui, { id });
    const { notebook_name, ...lida } = somarVersoes(resposta as NotaLida);
    const depois = aplicar(id, { ...lida, first_line: "" }, dela);
    if (!depois) return null;
    const { first_line: _, ...campos } = depois;
    const caderno = daqui.cadernos.find((item) => item.id === campos.notebook_id);
    return {
      ...campos,
      notebook_name:
        campos.notebook_id === lida.notebook_id ? notebook_name : (caderno?.name ?? null),
    };
  }

  const lidas = resposta as { items: NotaNaLista[]; mais: boolean };
  const { notebook, archived } = filtroDeNotas.parse(parametros);
  const doFiltro = (item: NotaNaLista) =>
    item.archived === (archived === "true") &&
    (!notebook || (item.notebook_id ?? "quick") === notebook);
  const chegadas = new Map(lidas.items.map((item) => [item.id, item]));
  const mudadas = [...filas].flatMap(([id, operacoes]) => {
    const chegada = chegadas.get(id);
    if (chegada) {
      const { notebook_name, ...campos } = chegada;
      const depois = aplicar(id, { ...campos, content: null, created_at: "" }, operacoes);
      if (!depois) return [];
      const item = { ...naLista(depois, daqui), versoes: chegada.versoes ?? 0 };
      const mesmo = depois.notebook_id === chegada.notebook_id;
      return [mesmo ? { ...item, notebook_id: chegada.notebook_id, notebook_name } : item];
    }
    const nasceu = operacoes.some(({ command }) => command === "criarNota");
    const local = nasceu && daqui.notas.find((item) => item.id === id);
    return local ? [{ ...naLista(local, daqui), versoes: 0 }] : [];
  });
  return {
    ...lidas,
    items: [...lidas.items.filter(({ id }) => !filas.has(id)), ...mudadas.filter(doFiltro)]
      .map(somarVersoes)
      .sort(maisNovaAntes),
  };
}

/** Uma nota ou um caderno com envio que só anda com a pessoa. */
export interface NotaPresa {
  id: string;
  operacao: string | null;
  motivo: string | null;
  /** O que foi escrito aqui e o serviço não levou, para copiar. */
  texto: string | null;
  momento: string;
}

function corrido(conteudo: unknown) {
  if (typeof conteudo !== "string") return "";
  const lido = lerDocumento(conteudo);
  return textoDoDocumento(
    "documento" in lido ? lido.documento : (JSON.parse(conteudo) as Documento),
  );
}

const COPIA_REFEITA =
  "A cópia deste Mac foi refeita antes do envio. Copie o texto e confira a nota.";

export function presasDeNotas({ pendencias }: Visao): NotaPresa[] {
  const doModulo = pendencias.filter(({ command }) => ehDeNota(command));
  return [...Map.groupBy(doModulo, ({ entityId }) => entityId)].flatMap(([id, todas]) => {
    const porSair = todas.filter(({ estado }) => estado !== "recebido");
    const presa = porSair.find((p) => RECUSADAS.has(p.estado) || deCopiaRefeita(p));
    const primeira = presa ?? porSair.find(({ estado }) => estado === "rascunho");
    if (!primeira) return [];
    const ultimo = (campo: string) =>
      porSair.findLast(({ changes }) => typeof changes[campo]?.next === "string")?.changes[campo]
        ?.next as string | undefined;
    const escrito = [ultimo("name"), ultimo("title"), corrido(ultimo("content"))]
      .filter(Boolean)
      .join("\n\n");
    return [
      {
        id,
        operacao: presa?.operationId ?? null,
        motivo:
          presa?.recibo?.message ??
          presa?.recusa?.message ??
          (presa && deCopiaRefeita(presa) ? COPIA_REFEITA : null),
        texto: escrito || null,
        momento: (porSair.at(-1) ?? primeira).criadaEm,
      },
    ];
  });
}

/** A nota como registro que se liga a outro, sem o serviço. O documento não sai daqui. */
export const notaVinculavelNoAparelho = {
  ...TIPO_VINCULAVEL,
  ler(visao: Visao, alvos: readonly string[]) {
    const notas = new Map(notasDoMotor(visao).notas.map((nota) => [nota.id, nota]));
    return new Map(
      alvos.flatMap((id) => {
        const nota = notas.get(id);
        return nota ? [[id, vinculoDaNota(nota)] as const] : [];
      }),
    );
  },
  listar(visao: Visao, limite: number) {
    return notasDoMotor(visao)
      .notas.sort((a, b) => b.changed_at.localeCompare(a.changed_at) || a.id.localeCompare(b.id))
      .slice(0, limite)
      .map((nota) => {
        const { titulo, situacao } = vinculoDaNota(nota);
        return { id: nota.id, titulo, situacao };
      });
  },
};

/**
 * A nota como registro que se liga a outro, no app sem conta. O nome vem do índice guardado: quem
 * abre um projeto não faz o Mac percorrer a pasta das notas.
 */
export const notaVinculavelNoApp = {
  ...TIPO_VINCULAVEL,
  modulo: "notas",
  ler(leitura: LeituraDaArea, alvos: readonly string[]) {
    const pedidas = new Set(alvos);
    return new Map(
      notasDoIndice(leitura)
        .filter((nota) => !nota.excluida && pedidas.has(nota.id))
        .map((nota) => [nota.id, vinculoDaNota(nota)] as const),
    );
  },
  listar(leitura: LeituraDaArea, limite: number) {
    return notasDoIndice(leitura)
      .filter((nota) => !nota.excluida)
      .sort((a, b) => b.changed_at.localeCompare(a.changed_at) || a.id.localeCompare(b.id))
      .slice(0, limite)
      .map((nota) => {
        const { titulo, situacao } = vinculoDaNota(nota);
        return { id: nota.id, titulo, situacao };
      });
  },
};

/** Cadernos vinculados mantêm o nome e o destino também sem rede. */
export const cadernoVinculavelNoAparelho = {
  tipo: "caderno",
  titulo: "Cadernos",
  icone: "arquivo",
  ler(visao: Visao, alvos: readonly string[]) {
    const cadernos = new Map(notasDoMotor(visao).cadernos.map((caderno) => [caderno.id, caderno]));
    return new Map(
      alvos.flatMap((id) => {
        const caderno = cadernos.get(id);
        return caderno
          ? [
              [
                id,
                { titulo: caderno.name, situacao: null, destino: `/notas?caderno=${id}` },
              ] as const,
            ]
          : [];
      }),
    );
  },
  listar(visao: Visao, limite: number) {
    return notasDoMotor(visao)
      .cadernos.slice(0, limite)
      .map((caderno) => ({ id: caderno.id, titulo: caderno.name, situacao: null }));
  },
};
