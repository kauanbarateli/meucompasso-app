/**
 * O documento de uma nota: formato nosso, com versão, que nenhum editor define. Vale o que
 * está nesta lista; o resto recusa o documento inteiro, no serviço e em quem lê.
 */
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
const PROIBIDO = /[^\P{Cc}\n\t]|\p{Cs}/u;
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
