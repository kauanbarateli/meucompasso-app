/**
 * O documento de uma nota: formato nosso, com versão, que nenhum editor define. Vale o que
 * está nesta lista; o resto recusa o documento inteiro, no serviço e em quem lê.
 */
import type { ComandoDeTeclado } from "@app/base/comandos";
export const VERSAO_DO_DOCUMENTO = 1;

export const LIMITES_DO_DOCUMENTO = {
  /** Em bytes UTF-8 do JSON guardado. */
  bytes: 512 * 1024,
  /** Blocos, itens de lista e trechos de texto. */
  elementos: 10_000,
  link: 2_048,
  linhaDaLista: 200,
} as const;

/** `text` pode ter quebra de linha: é a quebra dentro do mesmo bloco. */
export interface Trecho {
  text: string;
  bold?: true;
  italic?: true;
  link?: string;
}

export type Bloco =
  | { type: "paragraph"; content: Trecho[] }
  | { type: "quote"; content: Trecho[] }
  | { type: "heading"; level: 1 | 2; content: Trecho[] }
  | { type: "code"; text: string }
  | { type: "bullet_list"; items: Trecho[][] }
  | { type: "ordered_list"; items: Trecho[][] };

export interface Documento {
  version: typeof VERSAO_DO_DOCUMENTO;
  blocks: Bloco[];
}

export type Leitura = { documento: Documento } | { motivo: "grande" | "invalido" };

/** Controle que não seja quebra de linha ou tabulação, e metade solta de um par substituto. */
export const PROIBIDO = /[^\P{Cc}\n\t]|\p{Cs}/u;
const LINK = /^(?:https?:\/\/[^/?#]+|mailto:[^@]+@.+)/i;

const texto = (valor: unknown): valor is string =>
  typeof valor === "string" && !PROIBIDO.test(valor);

/** Só https, http e mailto: nada que o navegador execute. */
export function linkPermitido(valor: unknown): valor is string {
  return (
    typeof valor === "string" &&
    valor.length <= LIMITES_DO_DOCUMENTO.link &&
    !/[\s\p{Cc}\p{Cs}]/u.test(valor) &&
    LINK.test(valor)
  );
}

export const bytesDoTexto = (valor: string) => new TextEncoder().encode(valor).length;

const objeto = (valor: unknown): valor is Record<string, unknown> =>
  typeof valor === "object" && valor !== null && !Array.isArray(valor);

const somente = (valor: Record<string, unknown>, ...chaves: string[]) =>
  Object.keys(valor).every((chave) => chaves.includes(chave));

/**
 * A estrutura tem profundidade fixa (documento, bloco, item, trecho): nada aqui desce por
 * recursão, e a contagem para no primeiro elemento além do limite.
 */
function conferirEstrutura(valor: unknown): "grande" | "invalido" | null {
  if (!objeto(valor) || !somente(valor, "version", "blocks")) return "invalido";
  if (valor.version !== VERSAO_DO_DOCUMENTO || !Array.isArray(valor.blocks)) return "invalido";
  let elementos = 0;
  const cabe = (quantos: number) => {
    elementos += quantos;
    return elementos <= LIMITES_DO_DOCUMENTO.elementos;
  };

  const trechos = (lista: unknown): "grande" | "invalido" | null => {
    if (!Array.isArray(lista)) return "invalido";
    if (!cabe(lista.length)) return "grande";
    for (const trecho of lista) {
      if (!objeto(trecho) || !somente(trecho, "text", "bold", "italic", "link")) return "invalido";
      if (!texto(trecho.text) || !trecho.text) return "invalido";
      if (trecho.bold !== undefined && trecho.bold !== true) return "invalido";
      if (trecho.italic !== undefined && trecho.italic !== true) return "invalido";
      if (trecho.link !== undefined && !linkPermitido(trecho.link)) return "invalido";
    }
    return null;
  };

  if (!cabe(valor.blocks.length)) return "grande";
  for (const bloco of valor.blocks) {
    if (!objeto(bloco)) return "invalido";
    let erro: "grande" | "invalido" | null = "invalido";
    if (bloco.type === "paragraph" || bloco.type === "quote") {
      if (somente(bloco, "type", "content")) erro = trechos(bloco.content);
    } else if (bloco.type === "heading") {
      if (somente(bloco, "type", "level", "content") && (bloco.level === 1 || bloco.level === 2)) {
        erro = trechos(bloco.content);
      }
    } else if (bloco.type === "code") {
      if (somente(bloco, "type", "text") && texto(bloco.text)) erro = null;
    } else if (bloco.type === "bullet_list" || bloco.type === "ordered_list") {
      if (somente(bloco, "type", "items") && Array.isArray(bloco.items) && bloco.items.length) {
        if (!cabe(bloco.items.length)) return "grande";
        erro = null;
        for (const item of bloco.items) {
          erro = trechos(item);
          if (erro) break;
        }
      }
    }
    if (erro) return erro;
  }
  return null;
}

/** O tamanho é conferido antes de interpretar o JSON. */
export function lerDocumento(conteudo: string): Leitura {
  if (
    conteudo.length > LIMITES_DO_DOCUMENTO.bytes ||
    bytesDoTexto(conteudo) > LIMITES_DO_DOCUMENTO.bytes
  ) {
    return { motivo: "grande" };
  }
  let valor: unknown;
  try {
    valor = JSON.parse(conteudo);
  } catch {
    return { motivo: "invalido" };
  }
  const motivo = conferirEstrutura(valor);
  return motivo ? { motivo } : { documento: valor as Documento };
}

export const escreverDocumento = (blocos: Bloco[]) =>
  JSON.stringify({ version: VERSAO_DO_DOCUMENTO, blocks: blocos });

const juntar = (trechos: Trecho[]) => trechos.map((trecho) => trecho.text).join("");

function linhasDoBloco(bloco: Bloco): string[] {
  if (bloco.type === "code") return [bloco.text];
  if (bloco.type === "bullet_list" || bloco.type === "ordered_list") return bloco.items.map(juntar);
  return [juntar(bloco.content)];
}

/** O texto sem formatação, para a cópia dos dados e para "copiar tudo". */
export const textoDoDocumento = (documento: Documento) =>
  documento.blocks.flatMap(linhasDoBloco).join("\n");

/** O que a lista mostra quando a nota não tem título: a primeira linha com algo escrito. */
export function primeiraLinha(documento: Documento): string {
  for (const bloco of documento.blocks) {
    for (const parte of linhasDoBloco(bloco)) {
      const linha = parte.split("\n").find((pedaco) => pedaco.trim());
      if (linha) return [...linha.trim()].slice(0, LIMITES_DO_DOCUMENTO.linhaDaLista).join("");
    }
  }
  return "";
}

/** A nove décimos de um dos limites, para avisar antes de o serviço recusar. */
export function pertoDoLimite(conteudo: string): boolean {
  if (bytesDoTexto(conteudo) > 0.9 * LIMITES_DO_DOCUMENTO.bytes) return true;
  const lido = lerDocumento(conteudo);
  if (!("documento" in lido)) return false;
  const elementos = lido.documento.blocks.reduce((soma, bloco) => {
    if (bloco.type === "code") return soma + 1;
    if (bloco.type === "bullet_list" || bloco.type === "ordered_list") {
      return soma + 1 + bloco.items.reduce((itens, item) => itens + 1 + item.length, 0);
    }
    return soma + 1 + bloco.content.length;
  }, 0);
  return elementos > 0.9 * LIMITES_DO_DOCUMENTO.elementos;
}

/** Colado num título ou num nome, o que quebra a linha ou é controle vira espaço. */
export const emUmaLinha = (valor: string) => valor.replace(/[\p{Cc}\u2028\u2029]+/gu, " ");

export const documentoVazio = (documento: Documento) => !textoDoDocumento(documento).trim();

/** Texto corrido vira um parágrafo por trecho separado por linha em branco. */
export function documentoDoTexto(corrido: string): string {
  return escreverDocumento(
    corrido
      .replace(/\r\n?/g, "\n")
      .replace(new RegExp(PROIBIDO, "gu"), "")
      .split(/\n[^\S\n]*\n\s*/)
      .filter((parte) => parte.trim())
      .map((parte) => ({ type: "paragraph", content: [{ text: parte }] })),
  );
}

/** Um trecho da comparação. `diferente`: não está, assim, do outro lado. */
export interface Pedaco {
  texto: string;
  diferente: boolean;
}

/** Um bloco, ou um item de lista, como aparece num dos lados da comparação. */
export interface LinhaComparada {
  tipo: Bloco["type"];
  /** `mudou` tem um par do outro lado; `so_aqui` não tem. */
  marca: "igual" | "mudou" | "so_aqui";
  pedacos: Pedaco[];
}

type Passo = "igual" | "so_a" | "so_b";

/** Acima disto os dois textos são tratados como outro texto: a conta não cresce sem limite. */
const MUDANCAS_MAXIMAS = 1_500;

/** Os passos que levam `a` a `b` (Myers), ou nulo quando passam do limite. */
function passos(a: readonly string[], b: readonly string[]): Passo[] | null {
  const maximo = Math.min(a.length + b.length, MUDANCAS_MAXIMAS);
  const meio = maximo + 1;
  const v = new Int32Array(2 * maximo + 3);
  const em = (vetor: Int32Array, k: number) => vetor[meio + k] ?? 0;
  const desce = (vetor: Int32Array, k: number, d: number) =>
    k === -d || (k !== d && em(vetor, k - 1) < em(vetor, k + 1));
  const rastro: Int32Array[] = [];
  for (let d = 0; d <= maximo; d += 1) {
    rastro.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = desce(v, k, d) ? em(v, k + 1) : em(v, k - 1) + 1;
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x += 1;
      v[meio + k] = x;
      if (x >= a.length && x - k >= b.length) return voltar(a.length, b.length);
    }
  }
  return null;

  function voltar(fimA: number, fimB: number) {
    const volta: Passo[] = [];
    let x = fimA;
    let y = fimB;
    for (let d = rastro.length - 1; d >= 0; d -= 1) {
      const antes = rastro[d] as Int32Array;
      const k = x - y;
      const porBaixo = desce(antes, k, d);
      const anterior = porBaixo ? k + 1 : k - 1;
      const xAntes = em(antes, anterior);
      const yAntes = xAntes - anterior;
      while (x > xAntes && y > yAntes) {
        volta.push("igual");
        x -= 1;
        y -= 1;
      }
      if (d > 0) volta.push(porBaixo ? "so_b" : "so_a");
      x = xAntes;
      y = yAntes;
    }
    return volta.reverse();
  }
}

/** O começo e o fim iguais saem antes: é o caso comum, e a conta fica só no que mudou. */
function diferencas(a: readonly string[], b: readonly string[]): Passo[] {
  let comeco = 0;
  while (comeco < a.length && comeco < b.length && a[comeco] === b[comeco]) comeco += 1;
  let fim = 0;
  while (
    fim < a.length - comeco &&
    fim < b.length - comeco &&
    a[a.length - 1 - fim] === b[b.length - 1 - fim]
  ) {
    fim += 1;
  }
  const meioDeA = a.slice(comeco, a.length - fim);
  const meioDeB = b.slice(comeco, b.length - fim);
  const meio = passos(meioDeA, meioDeB) ?? [
    ...meioDeA.map((): Passo => "so_a"),
    ...meioDeB.map((): Passo => "so_b"),
  ];
  const iguais = (quantos: number) => Array<Passo>(quantos).fill("igual");
  return [...iguais(comeco), ...meio, ...iguais(fim)];
}

function emLinhas({ blocks }: Documento) {
  return blocks.flatMap((bloco) =>
    linhasDoBloco(bloco).map((corrido) => ({ tipo: bloco.type, texto: corrido })),
  );
}

/** Palavras, espaços e cada sinal à parte: trocar uma vírgula marca só a vírgula. */
const palavras = (corrido: string) => corrido.match(/\s+|[\p{L}\p{M}\p{N}_]+|./gu) ?? [];

/** Os pedaços de um lado, juntando os vizinhos com a mesma marca. */
function pedacos(partes: string[], caminho: Passo[], lado: "so_a" | "so_b"): Pedaco[] {
  const saida: Pedaco[] = [];
  let indice = 0;
  for (const passo of caminho) {
    if (passo !== "igual" && passo !== lado) continue;
    const diferente = passo === lado;
    const ultimo = saida.at(-1);
    const parte = partes[indice] ?? "";
    indice += 1;
    if (ultimo?.diferente === diferente) ultimo.texto += parte;
    else saida.push({ texto: parte, diferente });
  }
  return saida;
}

/** Dois textos corridos, palavra por palavra. */
export function compararTextos(a: string, b: string): [Pedaco[], Pedaco[]] {
  const [deA, deB] = [palavras(a), palavras(b)];
  const caminho = diferencas(deA, deB);
  return [pedacos(deA, caminho, "so_a"), pedacos(deB, caminho, "so_b")];
}

/**
 * As duas versões lado a lado: primeiro os blocos, depois as palavras de cada par que mudou. Os
 * blocos tirados e postos no mesmo lugar formam par, na ordem.
 */
export function compararDocumentos(a: Documento, b: Documento) {
  const [deA, deB] = [emLinhas(a), emLinhas(b)];
  const chave = ({ tipo, texto: corrido }: (typeof deA)[number]) => `${tipo}\n${corrido}`;
  const ladoA: LinhaComparada[] = [];
  const ladoB: LinhaComparada[] = [];
  let soA: typeof deA = [];
  let soB: typeof deB = [];
  const inteira = (linha: (typeof deA)[number], marca: "igual" | "so_aqui") => ({
    tipo: linha.tipo,
    marca,
    pedacos: [{ texto: linha.texto, diferente: marca !== "igual" }],
  });
  function fechar() {
    for (let i = 0; i < Math.max(soA.length, soB.length); i += 1) {
      const [um, outro] = [soA[i], soB[i]];
      if (um && outro) {
        const [pedacosA, pedacosB] = compararTextos(um.texto, outro.texto);
        ladoA.push({ tipo: um.tipo, marca: "mudou", pedacos: pedacosA });
        ladoB.push({ tipo: outro.tipo, marca: "mudou", pedacos: pedacosB });
      } else if (um) ladoA.push(inteira(um, "so_aqui"));
      else if (outro) ladoB.push(inteira(outro, "so_aqui"));
    }
    soA = [];
    soB = [];
  }
  let i = 0;
  let j = 0;
  for (const passo of diferencas(deA.map(chave), deB.map(chave))) {
    if (passo === "so_a") soA.push(deA[i++] as (typeof deA)[number]);
    else if (passo === "so_b") soB.push(deB[j++] as (typeof deB)[number]);
    else {
      fechar();
      ladoA.push(inteira(deA[i++] as (typeof deA)[number], "igual"));
      ladoB.push(inteira(deB[j++] as (typeof deB)[number], "igual"));
    }
  }
  fechar();
  return [ladoA, ladoB] as const;
}

/** Os comandos pelo teclado desta área. */
export const COMANDOS_DAS_NOTAS: readonly ComandoDeTeclado[] = [
  {
    id: "notas.nova",
    modulo: "notas",
    nome: "Nova nota",
    icone: "nota",
    atalho: "Alt+Shift+KeyN",
    tela: "/notas",
  },
];
