/** Leitura de extrato OFX em memória. Não acessa arquivos, rede nem relógio. */
import { diaCivil } from "@app/base/tempo";

export class MoedaDoOfxInvalida extends Error {
  constructor() {
    super("A moeda do extrato precisa ser real brasileiro (BRL).");
  }
}

const LIMITE_DO_ARQUIVO = 2_000_000;
const LIMITE_DE_TRANSACOES = 5_000;
const LIMITE_DE_NOS = 100_000;
const LIMITE_DE_PROFUNDIDADE = 64;
const LIMITE_DO_CAMPO = 4096;
/** Vale para o cabeçalho e para cada marcação ou comentário: nenhum banco passa disso. */
const LIMITE_DA_MARCACAO = 4096;
const LIMITE_DO_VALOR = 999_999_999;

type ErroDaLinha = "data_invalida" | "descricao_invalida" | "valor_invalido";
export type LinhaDoOfx =
  | {
      linha: number;
      dia: string;
      descricao: string;
      centavos: number;
      fitid: string | null;
      identidadeConfiavel: boolean;
    }
  | { linha: number; erro: ErroDaLinha };
/** `temTexto` poupa reler o texto do pai a cada filho. */
type No = { nome: string; texto: string; temTexto: boolean; filhos: No[] };
type Codificacao = "utf8" | "windows-1252" | "utf16le" | "utf16be";

function decodificar(bytes: Uint8Array): { texto: string; codificacao: Codificacao } {
  if (bytes.byteLength > LIMITE_DO_ARQUIVO) throw new Error("Arquivo maior que o limite de 2 MB.");
  const prefixo = Array.from(bytes.subarray(0, 4096), (byte) =>
    byte < 128 ? String.fromCharCode(byte) : " ",
  ).join("");
  const charset = /^CHARSET\s*:\s*([^\s]+)/im.exec(prefixo)?.[1]?.toUpperCase();
  const declaracao = /<\?xml\s+[^?]*encoding\s*=\s*["']([^"']+)["']/i
    .exec(prefixo)?.[1]
    ?.toUpperCase();
  const encoding = /^ENCODING\s*:\s*([^\s]+)/im.exec(prefixo)?.[1]?.toUpperCase();
  const bomUtf8 = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const bomLe = bytes[0] === 0xff && bytes[1] === 0xfe;
  const bomBe = bytes[0] === 0xfe && bytes[1] === 0xff;
  let codificacao: Codificacao;
  if (bomLe || (bytes[0] === 0x3c && bytes[1] === 0)) codificacao = "utf16le";
  else if (bomBe || (bytes[0] === 0 && bytes[1] === 0x3c)) codificacao = "utf16be";
  else {
    const dita = declaracao ?? charset ?? encoding;
    if (
      dita &&
      ![
        "1252",
        "WINDOWS-1252",
        "ISO-8859-1",
        "UTF-8",
        "UTF8",
        "USASCII",
        "US-ASCII",
        "NONE",
      ].includes(dita)
    )
      throw new Error("Codificação do OFX não suportada.");
    if (bomUtf8 && dita && ["1252", "WINDOWS-1252", "ISO-8859-1"].includes(dita))
      throw new Error("Codificação do OFX conflitante.");
    if (["1252", "WINDOWS-1252", "ISO-8859-1"].includes(dita ?? "")) codificacao = "windows-1252";
    else if (bomUtf8 || ["UTF-8", "UTF8"].includes(dita ?? "")) codificacao = "utf8";
    else {
      try {
        new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        codificacao = "utf8";
      } catch {
        codificacao = "windows-1252";
      }
    }
  }
  try {
    const rotulo =
      codificacao === "utf8"
        ? "utf-8"
        : codificacao === "utf16le"
          ? "utf-16le"
          : codificacao === "utf16be"
            ? "utf-16be"
            : "windows-1252";
    const texto = new TextDecoder(rotulo, { fatal: true }).decode(bytes);
    // Só o começo: sobre o arquivo inteiro, a expressão cresce com o quadrado dos espaços.
    const declarada = /<\?xml\s+[^?]*encoding\s*=\s*["']([^"']+)["']/i
      .exec(texto.slice(0, LIMITE_DA_MARCACAO))?.[1]
      ?.toUpperCase();
    if (
      (codificacao === "utf16le" || codificacao === "utf16be") &&
      declarada &&
      !["UTF-16", codificacao === "utf16le" ? "UTF-16LE" : "UTF-16BE"].includes(declarada)
    )
      throw new Error("Codificação do OFX conflitante.");
    return { texto, codificacao };
  } catch (erro) {
    if (erro instanceof Error && erro.message === "Codificação do OFX conflitante.") throw erro;
    throw new Error("Não foi possível decodificar o OFX.");
  }
}

function entidades(texto: string, xml: boolean): string {
  const nomes: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  if (xml && /&(?!amp;|lt;|gt;|quot;|apos;|#(?:[0-9]+|x[0-9a-fA-F]+);)/.test(texto))
    throw new Error("Entidade XML não permitida.");
  if (/&[A-Za-z][A-Za-z0-9._:-]*;/.test(texto.replace(/&(amp|lt|gt|quot|apos);/g, "")))
    throw new Error("Entidade XML não permitida.");
  return texto.replace(
    /&(amp|lt|gt|quot|apos|#(?:[0-9]+|x[0-9a-fA-F]+));/g,
    (_inteiro, nome: string) => {
      if (!nome.startsWith("#")) return nomes[nome] ?? "";
      const codigo = nome.startsWith("#x")
        ? Number.parseInt(nome.slice(2), 16)
        : Number.parseInt(nome.slice(1), 10);
      if (
        !Number.isSafeInteger(codigo) ||
        !(
          codigo === 9 ||
          codigo === 10 ||
          codigo === 13 ||
          (codigo >= 0x20 && codigo <= 0xd7ff) ||
          (codigo >= 0xe000 && codigo <= 0xfffd) ||
          (codigo >= 0x10000 && codigo <= 0x10ffff)
        )
      )
        throw new Error("Caractere XML inválido.");
      return String.fromCodePoint(codigo);
    },
  );
}

/**
 * Separa marcação de texto numa passada só. Uma expressão que volta atrás travaria o serviço num
 * arquivo feito para isso.
 */
function partesDoCorpo(corpo: string): string[] {
  const partes: string[] = [];
  let inicio = 0;
  while (inicio < corpo.length) {
    let fim: number;
    if (corpo[inicio] !== "<") {
      const proxima = corpo.indexOf("<", inicio);
      fim = proxima < 0 ? corpo.length : proxima;
    } else {
      const comentario = corpo.startsWith("<!--", inicio);
      const fecho = comentario ? "-->" : ">";
      const achado = corpo.indexOf(fecho, inicio + (comentario ? 4 : 1));
      if (achado < 0) throw new Error("Estrutura OFX inválida.");
      fim = achado + fecho.length;
      if (fim - inicio > LIMITE_DA_MARCACAO) throw new Error("Marcação OFX excede o limite.");
    }
    partes.push(corpo.slice(inicio, fim));
    inicio = fim;
  }
  return partes;
}

/** A árvore não resolve DTD, entidade externa, instrução de processamento nem URL. */
function arvore(texto: string): { raiz: No; versao: "sgml" | "xml" } {
  const inicio = texto.search(/<OFX(?:\s|>)/i);
  if (inicio < 0) throw new Error("Arquivo não contém OFX.");
  if (inicio > LIMITE_DA_MARCACAO) throw new Error("Cabeçalho OFX excede o limite.");
  const cabecalho = texto.slice(0, inicio);
  const xml = /<\?xml\b/i.test(cabecalho) || /<\?OFX\b/i.test(cabecalho);
  if (/<!ENTITY\b|<!DOCTYPE[^>]*\[/i.test(cabecalho))
    throw new Error("Declaração de entidade não permitida.");
  if (xml) {
    const restante = cabecalho
      .replace(/<\?xml\s[^?]*\?>/gi, "")
      .replace(/<\?OFX\s[^?]*\?>/gi, "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(
        /<!DOCTYPE\s+OFX(?:\s+SYSTEM\s+(?:"[^"]*"|'[^']*')|\s+PUBLIC\s+(?:"[^"]*"|'[^']*')\s+(?:"[^"]*"|'[^']*'))?\s*>/gi,
        "",
      );
    if (restante.trim()) throw new Error("Cabeçalho XML inválido.");
  } else if (/<[!?]/.test(cabecalho)) throw new Error("Cabeçalho OFX inválido.");
  const corpo = texto.slice(inicio);
  const partes = partesDoCorpo(corpo);
  const pilha: No[] = [];
  let raiz: No | null = null;
  let quantidade = 0;
  let transacoes = 0;
  for (const parte of partes) {
    if (parte.startsWith("<!--")) continue;
    if (!parte.startsWith("<")) {
      const atual = pilha.at(-1);
      if (!atual) {
        if (parte.trim()) throw new Error("Texto fora do OFX.");
        continue;
      }
      if (atual.filhos.length && parte.trim()) throw new Error("Estrutura OFX inválida.");
      const lido = entidades(parte, xml);
      atual.texto += lido;
      if (!atual.temTexto && lido.trim()) atual.temTexto = true;
      if (atual.texto.length > LIMITE_DO_CAMPO) throw new Error("Campo OFX excede o limite.");
      continue;
    }
    // O espaço antes de cada atributo é obrigatório: sem ambiguidade, a expressão não volta atrás.
    const tag =
      /^<(\/)?([A-Za-z][A-Za-z0-9_.:-]*)(?:\s+[A-Za-z_:][A-Za-z0-9_.:-]*\s*=\s*(?:"[^"<>]*"|'[^'<>]*'))*\s*(\/?)>$/.exec(
        parte,
      );
    if (!tag) throw new Error("Estrutura OFX inválida.");
    const nome = (tag[2] ?? "").toUpperCase();
    if (tag[1]) {
      if (tag[3]) throw new Error("Estrutura OFX inválida.");
      if (!xml)
        while (pilha.length && pilha.at(-1)?.nome !== nome && !pilha.at(-1)?.filhos.length)
          pilha.pop();
      if (pilha.at(-1)?.nome !== nome) throw new Error("Estrutura OFX inválida.");
      pilha.pop();
      continue;
    }
    if (!xml && pilha.at(-1)?.temTexto && !pilha.at(-1)?.filhos.length) pilha.pop();
    const pai = pilha.at(-1);
    if (pai?.temTexto) throw new Error("Estrutura OFX inválida.");
    const no: No = { nome, texto: "", temTexto: false, filhos: [] };
    if (++quantidade > LIMITE_DE_NOS || pilha.length >= LIMITE_DE_PROFUNDIDADE)
      throw new Error("Estrutura OFX excede o limite.");
    if (nome === "STMTTRN" && ++transacoes > LIMITE_DE_TRANSACOES)
      throw new Error("Extrato tem mais de 5.000 linhas.");
    if (pai) pai.filhos.push(no);
    else {
      if (raiz || nome !== "OFX") throw new Error("Estrutura OFX inválida.");
      raiz = no;
    }
    if (!tag[3]) pilha.push(no);
  }
  if (!raiz || pilha.length) throw new Error("Estrutura OFX incompleta.");
  return { raiz, versao: xml ? "xml" : "sgml" };
}

function descendentes(no: No, nome: string): No[] {
  const encontrados: No[] = [];
  const pendentes = [no];
  while (pendentes.length) {
    const atual = pendentes.pop();
    if (!atual) break;
    if (atual.nome === nome) encontrados.push(atual);
    for (let i = atual.filhos.length - 1; i >= 0; i--) {
      const filho = atual.filhos[i];
      if (filho) pendentes.push(filho);
    }
  }
  return encontrados;
}
function unico(no: No, nome: string): No | null {
  const encontrados = no.filhos.filter((filho) => filho.nome === nome);
  return encontrados.length === 1 ? (encontrados[0] ?? null) : null;
}
function campo(no: No, nome: string): string | null {
  const valor = unico(no, nome);
  return valor && !valor.filhos.length ? valor.texto.trim() : null;
}
function dia(texto: string | null): string | null {
  const partes =
    /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2})(?:\.\d{1,3})?(?:\[([+-]?\d{1,2}(?:\.\d+)?)(?::[A-Za-z0-9_+/-]+)?\])?)?$/.exec(
      texto ?? "",
    );
  if (
    !partes ||
    (partes[4] !== undefined &&
      (Number(partes[4]) > 23 || Number(partes[5]) > 59 || Number(partes[6]) > 59)) ||
    (partes[7] !== undefined && Math.abs(Number(partes[7])) > 14)
  )
    return null;
  try {
    return diaCivil(`${partes[1]}-${partes[2]}-${partes[3]}`);
  } catch {
    return null;
  }
}
function centavos(texto: string | null): number | null {
  const partes = /^([+-]?)(\d+)(?:\.(\d{1,2}))?$/.exec(texto ?? "");
  if (!partes) return null;
  const inteiro = (partes[2] ?? "").replace(/^0+/, "") || "0";
  if (inteiro.length > 8) return null;
  const valor = Number(inteiro) * 100 + Number((partes[3] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(valor) || valor < 1 || valor > LIMITE_DO_VALOR) return null;
  return partes[1] === "-" ? -valor : valor;
}

/** Extrai um único extrato de conta. FITIDs repetidos seguem à conferência sem descarte. */
export function lerExtratoOfx(bytes: Uint8Array) {
  const { texto, codificacao } = decodificar(bytes);
  const { raiz, versao } = arvore(texto);
  const extratos = descendentes(raiz, "STMTRS");
  if (extratos.length !== 1) throw new Error("Escolha um OFX com um único extrato bancário.");
  const extrato = extratos[0];
  if (!extrato) throw new Error("Extrato ausente.");
  const moeda = campo(extrato, "CURDEF")?.toUpperCase();
  if (
    moeda !== "BRL" ||
    descendentes(extrato, "CURSYM").some((no) => no.texto.trim().toUpperCase() !== "BRL")
  )
    throw new MoedaDoOfxInvalida();
  const bancaria = unico(extrato, "BANKACCTFROM");
  const transacoes = unico(extrato, "BANKTRANLIST");
  if (!bancaria || !transacoes) throw new Error("Conta ou lista bancária ausente no OFX.");
  const instituicao = campo(bancaria, "BANKID");
  const conta = campo(bancaria, "ACCTID");
  const agencia = campo(bancaria, "BRANCHID");
  if (
    !instituicao ||
    !conta ||
    instituicao.length > 255 ||
    conta.length > 255 ||
    (agencia?.length ?? 0) > 255 ||
    /[\p{Cc}]/u.test(instituicao + conta + (agencia ?? ""))
  )
    throw new Error("Identidade bancária inválida no OFX.");
  const registros = transacoes.filhos.filter((no) => no.nome === "STMTTRN");
  if (descendentes(raiz, "STMTTRN").length !== registros.length)
    throw new Error("Transações fora do extrato bancário.");
  const ids = registros.map((no) => campo(no, "FITID"));
  const frequencias = new Map<string, number>();
  for (const id of ids) if (id) frequencias.set(id, (frequencias.get(id) ?? 0) + 1);
  const linhas: LinhaDoOfx[] = registros.map((no, indice) => {
    const linha = indice + 1;
    const lidoDia = dia(campo(no, "DTPOSTED"));
    if (!lidoDia) return { linha, erro: "data_invalida" };
    const descricao = campo(no, "NAME") || campo(no, "MEMO");
    if (!descricao || descricao.length > 80 || /[\p{Cc}]/u.test(descricao))
      return { linha, erro: "descricao_invalida" };
    const valor = centavos(campo(no, "TRNAMT"));
    if (valor === null) return { linha, erro: "valor_invalido" };
    const candidato = ids[indice] || null;
    const fitid =
      candidato && candidato.length <= 255 && !/[\p{Cc}]/u.test(candidato) ? candidato : null;
    return {
      linha,
      dia: lidoDia,
      descricao,
      centavos: valor,
      fitid,
      identidadeConfiavel: !!fitid && frequencias.get(fitid) === 1,
    };
  });
  return {
    versao,
    codificacao,
    instituicao,
    agencia: agencia || null,
    conta,
    moeda: "BRL" as const,
    linhas,
  };
}
