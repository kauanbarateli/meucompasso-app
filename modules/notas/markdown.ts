/**
 * A nota como arquivo `.md`: o cabeçalho, o corpo e a ida e volta entre o corpo e o documento.
 * Só vira documento o que o editor representa. O resto devolve nulo: quem chama mostra o texto
 * como está e não regrava, porque regravar perderia o que o editor não tem.
 */
import {
  type Bloco,
  type Documento,
  escreverDocumento,
  lerDocumento,
  linkPermitido,
  PROIBIDO,
  type Trecho,
  VERSAO_DO_DOCUMENTO,
} from "./dominio.ts";

/** Campos do cabeçalho que são do MindSail. Os outros passam como estão. */
export const CAMPOS_DO_CABECALHO = ["id", "criada", "arquivada", "titulo"] as const;
export type CampoDoCabecalho = (typeof CAMPOS_DO_CABECALHO)[number];

export interface Arquivo {
  /** As linhas entre os dois `---`, como vieram. Nulo: o arquivo não tem cabeçalho. */
  cabecalho: string[] | null;
  /** O texto depois do cabeçalho, com quebras `\n`. */
  corpo: string;
  bom: boolean;
  crlf: boolean;
}

const LINHA_DE_CABECALHO = /^(?:\s|#|-(?:\s|$)|[^\s:][^:]*:(?:\s|$)|$)/;

export function lerArquivo(texto: string): Arquivo {
  const bom = texto.startsWith("\uFEFF");
  const semBom = bom ? texto.slice(1) : texto;
  const crlf = semBom.includes("\r\n");
  const normal = crlf ? semBom.replaceAll("\r\n", "\n") : semBom;
  const sem: Arquivo = { cabecalho: null, corpo: normal, bom, crlf };
  const linhas = normal.split("\n");
  if (linhas[0] !== "---") return sem;
  const fim = linhas.findIndex((linha, n) => n > 0 && (linha === "---" || linha === "..."));
  if (fim < 0) return sem;
  const cabecalho = linhas.slice(1, fim);
  // Sem cara de YAML, os dois `---` são linhas do texto, e não um cabeçalho.
  if (!cabecalho.every((linha) => LINHA_DE_CABECALHO.test(linha))) return sem;
  let corpo = linhas.slice(fim + 1).join("\n");
  // A linha em branco logo depois do cabeçalho só separa.
  if (corpo.startsWith("\n")) corpo = corpo.slice(1);
  return { cabecalho, corpo, bom, crlf };
}

export function escreverArquivo({ cabecalho, corpo, bom, crlf }: Arquivo): string {
  const topo = cabecalho ? `${["---", ...cabecalho, "---"].join("\n")}\n` : "";
  const texto = `${topo}${cabecalho && corpo ? "\n" : ""}${corpo}`;
  return `${bom ? "\uFEFF" : ""}${crlf ? texto.replaceAll("\n", "\r\n") : texto}`;
}

const doCampo = (nome: CampoDoCabecalho) => new RegExp(`^${nome}:(?:[ \\t]+(.*?))?[ \\t]*$`);

function semAspas(valor: string): string {
  if (valor.length > 1 && valor.startsWith('"') && valor.endsWith('"')) {
    try {
      return String(JSON.parse(valor));
    } catch {
      return valor.slice(1, -1);
    }
  }
  if (valor.length > 1 && valor.startsWith("'") && valor.endsWith("'")) {
    return valor.slice(1, -1).replaceAll("''", "'");
  }
  return valor;
}

/** O valor de uma linha `campo: valor`. Nulo quando o campo não está no cabeçalho. */
export function campoDoCabecalho(arquivo: Arquivo, nome: CampoDoCabecalho): string | null {
  for (const linha of arquivo.cabecalho ?? []) {
    const achado = doCampo(nome).exec(linha);
    if (achado) return semAspas(achado[1] ?? "");
  }
  return null;
}

/**
 * Troca ou acrescenta só os campos pedidos. `null` tira o campo. O valor vai como é escrito:
 * quem chama põe as aspas.
 */
export function comCampos(
  arquivo: Arquivo,
  campos: Partial<Record<CampoDoCabecalho, string | null>>,
): Arquivo {
  const linhas = [...(arquivo.cabecalho ?? [])];
  for (const [nome, valor] of Object.entries(campos) as [CampoDoCabecalho, string | null][]) {
    const n = linhas.findIndex((linha) => doCampo(nome).test(linha));
    // Um campo com mais linhas embaixo não é um dos nossos: fica como está.
    if (n >= 0 && /^[ \t]+\S/.test(linhas[n + 1] ?? "")) continue;
    if (valor === null) {
      if (n >= 0) linhas.splice(n, 1);
    } else if (n >= 0) linhas[n] = `${nome}: ${valor}`;
    else linhas.push(`${nome}: ${valor}`);
  }
  return { ...arquivo, cabecalho: linhas };
}

// ---------------------------------------------------------------------------------------------
// Texto dentro de um bloco

interface Marcas {
  b: boolean;
  i: boolean;
}

type Item =
  | { k: "texto"; v: string; m: Marcas }
  | {
      k: "marca";
      c: string;
      n: number;
      total: number;
      abre: boolean;
      fecha: boolean;
      m: Marcas;
    }
  | { k: "link"; href: string; dentro: Item[]; m: Marcas }
  | { k: "tag"; tag: "b" | "i"; fecha: boolean; m: Marcas };

/** O que o editor não representa. */
class Desconhecido extends Error {}

const desconhecido = (): never => {
  throw new Desconhecido();
};

const PONTUACAO_ASCII = /^[!-/:-@[-`{-~]$/;
const ESPACO = /^\s?$/u;
const PONTUACAO = /^[\p{P}\p{S}]$/u;
const ENTIDADE = /^&(#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/;
const NOMEADAS: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"' };

function daEntidade(nome: string): string {
  if (nome[0] !== "#") return NOMEADAS[nome] ?? desconhecido();
  const hexa = nome[1] === "x" || nome[1] === "X";
  const codigo = Number.parseInt(nome.slice(hexa ? 2 : 1), hexa ? 16 : 10);
  if (!codigo || codigo > 0x10ffff) return desconhecido();
  const letra = String.fromCodePoint(codigo);
  return PROIBIDO.test(letra) ? desconhecido() : letra;
}

/** Onde fecha cada `[`, numa passada só. */
function colchetes(s: string): Map<number, number> {
  const pares = new Map<number, number>();
  const abertos: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\") i++;
    else if (s[i] === "[") abertos.push(i);
    else if (s[i] === "]") {
      const abriu = abertos.pop();
      if (abriu !== undefined) pares.set(abriu, i);
    }
  }
  return pares;
}

const semEscapes = (texto: string) =>
  texto.replace(/\\([!-/:-@[-`{-~])|&(#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z]+);/g, (tudo, p, e) =>
    p ? p : e ? daEntidade(e) : tudo,
  );

/** O destino de `](…)`. Devolve onde o link acaba; título ou destino proibido não entram. */
function destino(s: string, abre: number): { href: string; fim: number } {
  let i = abre + 1;
  while (s[i] === " " || s[i] === "\n") i++;
  let bruto = "";
  if (s[i] === "<") {
    for (i++; i < s.length && s[i] !== ">" && s[i] !== "\n"; i++) {
      if (s[i] === "\\") bruto += s[i++];
      bruto += s[i];
    }
    if (s[i] !== ">") return desconhecido();
    i++;
  } else {
    let abertos = 0;
    for (; i < s.length && s[i] !== " " && s[i] !== "\n"; i++) {
      if (s[i] === "\\") bruto += s[i++];
      else if (s[i] === "(") abertos++;
      else if (s[i] === ")") {
        if (!abertos) break;
        abertos--;
      }
      bruto += s[i];
    }
  }
  while (s[i] === " " || s[i] === "\n") i++;
  const href = semEscapes(bruto);
  if (s[i] !== ")" || !linkPermitido(href)) return desconhecido();
  return { href, fim: i };
}

/** Lê um trecho corrido. `sinais` recebe o que não foi escapado, para achar o que falta. */
function varrer(s: string, sinais: string[], emLink: boolean): Item[] {
  const itens: Item[] = [];
  const pares = colchetes(s);
  let solto = "";
  const soltar = () => {
    if (solto) itens.push({ k: "texto", v: solto, m: { b: false, i: false } });
    solto = "";
  };
  const letra = (valor: string, sinal = valor) => {
    solto += valor;
    sinais.push(sinal);
  };
  const ancora = (href: string, dentro: Item[]) => {
    if (emLink) desconhecido();
    soltar();
    itens.push({ k: "link", href, dentro, m: { b: false, i: false } });
    sinais.push("x");
  };

  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    const resto = () => s.slice(i, i + 2100);
    if (c === "\\") {
      const proximo = s[i + 1] ?? "";
      if (PONTUACAO_ASCII.test(proximo)) {
        letra(proximo, "x");
        i++;
      } else if (proximo !== "\n") letra(c);
    } else if (c === "&") {
      const achado = ENTIDADE.exec(resto());
      if (achado) {
        letra(daEntidade(achado[1] as string), "x");
        i += achado[0].length - 1;
      } else letra(c);
    } else if (c === "`") {
      let n = 1;
      while (s[i + n] === "`") n++;
      // Uma sequência igual mais adiante fecha um código no meio da linha.
      const fecha = new RegExp(`(?<!\`)\`{${n}}(?!\`)`, "g");
      fecha.lastIndex = i + n;
      if (fecha.test(s)) desconhecido();
      letra(s.slice(i, i + n));
      i += n - 1;
    } else if (c === "<") {
      const quebra = /^<br[ \t]*\/?>/i.exec(resto());
      const tag = /^<(\/?)(strong|em|b|i)>/i.exec(resto());
      const url = /^<((?:https?:\/\/|mailto:)[^\s<>]*)>/i.exec(resto());
      const email = /^<([^\s<>@\\/]+@[^\s<>@\\/]+\.[^\s<>@\\/]+)>/.exec(resto());
      if (quebra) {
        letra("\n", "x");
        i += quebra[0].length - 1;
      } else if (tag) {
        soltar();
        const nome = (tag[2] as string).toLowerCase();
        itens.push({
          k: "tag",
          tag: nome === "strong" || nome === "b" ? "b" : "i",
          fecha: tag[1] === "/",
          m: { b: false, i: false },
        });
        sinais.push("x");
        i += tag[0].length - 1;
      } else if (url ?? email) {
        const achado = (url ?? email) as RegExpExecArray;
        const texto = achado[1] as string;
        const href = url ? texto : `mailto:${texto}`;
        if (!linkPermitido(href)) desconhecido();
        ancora(href, [{ k: "texto", v: texto, m: { b: false, i: false } }]);
        i += achado[0].length - 1;
      } else if (/^<(?:\/?[A-Za-z][A-Za-z0-9-]*(?:[\s/][^<>]*)?>|!|\?)/.test(resto())) {
        desconhecido();
      } else letra(c);
    } else if (c === "!" && s[i + 1] === "[") {
      const fecha = pares.get(i + 1);
      // Imagem ou arquivo embutido.
      if (fecha !== undefined && (s[i + 2] === "[" || s[fecha + 1] === "(" || s[fecha + 1] === "["))
        desconhecido();
      letra(c);
    } else if (c === "[") {
      const fecha = pares.get(i);
      if (fecha === undefined) {
        letra(c);
        continue;
      }
      const depois = s[fecha + 1];
      // `[[…]]`, nota de rodapé, referência e definição de link.
      if (s[i + 1] === "[" || s[i + 1] === "^") desconhecido();
      if (depois === "[" && pares.has(fecha + 1)) desconhecido();
      if (depois === ":" && (i === 0 || s[i - 1] === "\n")) desconhecido();
      if (depois !== "(") {
        letra(c);
        continue;
      }
      const { href, fim } = destino(s, fecha + 1);
      const dentro = varrer(s.slice(i + 1, fecha), sinais, true);
      if (!dentro.length) desconhecido();
      ancora(href, dentro);
      i = fim;
    } else if (c === "*" || c === "_") {
      let n = 1;
      while (s[i + n] === c) n++;
      const antes = [...s.slice(Math.max(0, i - 2), i)].at(-1) ?? "";
      const depois = [...s.slice(i + n, i + n + 2)][0] ?? "";
      const esquerda =
        !ESPACO.test(depois) &&
        (!PONTUACAO.test(depois) || ESPACO.test(antes) || PONTUACAO.test(antes));
      const direita =
        !ESPACO.test(antes) &&
        (!PONTUACAO.test(antes) || ESPACO.test(depois) || PONTUACAO.test(depois));
      soltar();
      itens.push({
        k: "marca",
        c,
        n,
        total: n,
        abre: c === "*" ? esquerda : esquerda && (!direita || PONTUACAO.test(antes)),
        fecha: c === "*" ? direita : direita && (!esquerda || PONTUACAO.test(depois)),
        m: { b: false, i: false },
      });
      sinais.push("*");
      i += n - 1;
    } else letra(c);
  }
  soltar();
  return itens;
}

type Marca = Extract<Item, { k: "marca" }>;

/** O casamento de `*` e `_` do CommonMark: o par mais próximo primeiro. */
function enfase(itens: Item[]) {
  let abertos: number[] = [];
  /** Até onde já se sabe que não há par, para cada tipo de fechamento. */
  const piso = new Map<string, number>();
  itens.forEach((item, j) => {
    if (item.k === "link") enfase(item.dentro);
    if (item.k !== "marca") return;
    while (item.fecha && item.n > 0) {
      const chave = `${item.c}${item.total % 3}${item.abre}`;
      const limite = piso.get(chave) ?? 0;
      let p = abertos.length - 1;
      for (; p >= limite; p--) {
        const outro = itens[abertos[p] as number] as Marca;
        if (outro.c !== item.c) continue;
        const soma = outro.total + item.total;
        const impar = (item.abre || outro.fecha) && soma % 3 === 0;
        if (impar && !(outro.total % 3 === 0 && item.total % 3 === 0)) continue;
        break;
      }
      if (p < limite) {
        piso.set(chave, abertos.length);
        break;
      }
      const i = abertos[p] as number;
      const outro = itens[i] as Marca;
      const uso = outro.n >= 2 && item.n >= 2 ? 2 : 1;
      for (let k = i + 1; k < j; k++) (itens[k] as Item).m[uso === 2 ? "b" : "i"] = true;
      outro.n -= uso;
      item.n -= uso;
      abertos = abertos.slice(0, outro.n ? p + 1 : p);
      for (const [nome, valor] of piso) piso.set(nome, Math.min(valor, abertos.length));
    }
    if (item.abre && item.n > 0) abertos.push(j);
  });
}

/** `<strong>` e `<em>`, em pares bem aninhados. */
function etiquetas(itens: Item[]) {
  const abertas: { tag: "b" | "i"; n: number }[] = [];
  itens.forEach((item, j) => {
    if (item.k === "link") etiquetas(item.dentro);
    if (item.k !== "tag") return;
    if (!item.fecha) {
      abertas.push({ tag: item.tag, n: j });
      return;
    }
    const par = abertas.pop();
    if (par?.tag !== item.tag) desconhecido();
    for (let k = (par as { n: number }).n + 1; k < j; k++) (itens[k] as Item).m[item.tag] = true;
  });
  if (abertas.length) desconhecido();
}

function juntar(trechos: Trecho[]): Trecho[] {
  const juntos: Trecho[] = [];
  for (const { text, bold, italic, link } of trechos) {
    if (!text) continue;
    const anterior = juntos.at(-1);
    if (
      anterior &&
      anterior.bold === bold &&
      anterior.italic === italic &&
      anterior.link === link
    ) {
      anterior.text += text;
    } else {
      // As chaves vêm na ordem das marcas do editor: o documento lido sai igual, letra por letra.
      juntos.push({
        text,
        ...(link === undefined ? {} : { link }),
        ...(bold ? { bold } : {}),
        ...(italic ? { italic } : {}),
      });
    }
  }
  return juntos;
}

function achatar(itens: Item[], fora: Marcas, link: string | undefined, saida: Trecho[]) {
  for (const item of itens) {
    const m = { b: fora.b || item.m.b, i: fora.i || item.m.i };
    if (item.k === "link") achatar(item.dentro, m, item.href, saida);
    else if (item.k !== "tag") {
      saida.push({
        text: item.k === "texto" ? item.v : item.c.repeat(item.n),
        ...(m.b ? { bold: true as const } : {}),
        ...(m.i ? { italic: true as const } : {}),
        ...(link === undefined ? {} : { link }),
      });
    }
  }
}

/** Destaque, riscado, fórmula e comentário, que o Obsidian desenha e o editor não. */
const OUTROS_SINAIS =
  /==(?=[^\s=])[^\n]*?[^\s=]==|~~(?=[^\s~])[^\n]*?[^\s~]~~|%%|\$\$|\$[^\s$](?:[^$\n]*[^\s$\\])?\$(?!\d)/;

function corrido(texto: string): Trecho[] {
  const sinais: string[] = [];
  const itens = varrer(texto, sinais, false);
  if (OUTROS_SINAIS.test(sinais.join(""))) desconhecido();
  enfase(itens);
  etiquetas(itens);
  const trechos: Trecho[] = [];
  achatar(itens, { b: false, i: false }, undefined, trechos);
  return juntar(trechos);
}

// ---------------------------------------------------------------------------------------------
// Blocos

const EM_BRANCO = /^[ \t]*$/;
const CERCA = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const TITULO = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const REGUA = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const CITACAO = /^ {0,3}>(?: |(?=\t))?(.*)$/;
const ITEM = /^( {0,3})(?:([-+*])|(\d{1,9})([.)]))(?:([ \t]+)(.*))?$/;
const SUBLINHADO = /^ {0,3}(=+|-+)[ \t]*$/;
const LINHA_DE_TABELA = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const QUEBRA_SOZINHA = /^<br[ \t]*\/?>[ \t]*$/i;

const abreBloco = (linha: string) =>
  CERCA.test(linha) || TITULO.test(linha) || CITACAO.test(linha) || REGUA.test(linha);

/** Uma lista ou um item numerado só interrompem um parágrafo se tiverem texto. */
function interrompe(linha: string): boolean {
  if (abreBloco(linha)) return true;
  const item = ITEM.exec(linha);
  return !!item?.[6] && (item[3] === undefined || item[3] === "1");
}

const semRecuo = (linha: string) => linha.replace(/^[ \t]+/, "");

function linhasCorridas(linhas: string[]): Trecho[] {
  return corrido(
    linhas
      .map(semRecuo)
      .map((linha) => (QUEBRA_SOZINHA.test(linha) ? "" : linha))
      .join("\n"),
  );
}

function citacao(linhas: string[]): Bloco {
  if (linhas.length === 1 && EM_BRANCO.test(linhas[0] as string))
    return { type: "quote", content: [] };
  for (const linha of linhas) {
    // Parágrafos, listas e avisos dentro da citação não cabem no bloco do editor.
    if (EM_BRANCO.test(linha) || interrompe(linha) || /^ {4}|^\t/.test(linha)) desconhecido();
    if (ITEM.test(linha) || LINHA_DE_TABELA.test(linha)) desconhecido();
  }
  // `[!tipo]` é o aviso do Obsidian; com `(` logo depois é um link.
  if (/^\s*\[![^\]\\]*\](?!\()/.test(linhas[0] as string)) desconhecido();
  return { type: "quote", content: linhasCorridas(linhas) };
}

function lerBlocos(corpo: string): Bloco[] {
  const linhas = corpo.split("\n");
  // A última quebra só termina o arquivo.
  if (linhas.at(-1) === "") linhas.pop();
  const blocos: Bloco[] = [];
  let brancas = 0;
  let houve = false;
  const vazios = (quantos: number) => {
    for (let n = 0; n < quantos; n++) blocos.push({ type: "paragraph", content: [] });
  };
  const linha = (n: number) => linhas[n] as string;

  let i = 0;
  while (i < linhas.length) {
    if (EM_BRANCO.test(linha(i))) {
      brancas++;
      i++;
      continue;
    }
    // Entre dois blocos, uma linha em branco só separa; as outras são parágrafos vazios.
    vazios(houve ? brancas - 1 : brancas);
    brancas = 0;
    houve = true;
    const atual = linha(i);
    if (/^ {4}|^ {0,3}\t/.test(atual)) desconhecido();

    const cerca = CERCA.exec(atual);
    if (cerca && !(cerca[1]?.startsWith("`") && cerca[2]?.includes("`"))) {
      // A linguagem do código não existe no editor e se perderia.
      if (cerca[2]?.trim()) desconhecido();
      const marca = cerca[1] as string;
      const fecha = new RegExp(`^ {0,3}${marca[0]}{${marca.length},}[ \\t]*$`);
      const recuo = atual.length - atual.trimStart().length;
      const dentro: string[] = [];
      for (i++; i < linhas.length && !fecha.test(linha(i)); i++) {
        dentro.push(linha(i).replace(new RegExp(`^ {0,${recuo}}`), ""));
      }
      if (i === linhas.length) desconhecido();
      i++;
      blocos.push({ type: "code", text: dentro.join("\n") });
      continue;
    }

    const titulo = TITULO.exec(atual);
    if (titulo) {
      const nivel = (titulo[1] as string).length;
      if (nivel > 2) desconhecido();
      const texto = (titulo[2] ?? "").replace(/(^|[ \t])#+[ \t]*$/, "");
      blocos.push({ type: "heading", level: nivel as 1 | 2, content: corrido(semRecuo(texto)) });
      i++;
      continue;
    }

    if (REGUA.test(atual)) desconhecido();

    if (CITACAO.test(atual)) {
      const dentro: string[] = [];
      for (; i < linhas.length; i++) {
        const citada = CITACAO.exec(linha(i));
        if (citada) dentro.push(citada[1] as string);
        // Sem o `>`, a linha seguinte ainda é da citação.
        else if (!EM_BRANCO.test(linha(i)) && !interrompe(linha(i)) && dentro.at(-1)?.trim())
          dentro.push(linha(i));
        else break;
      }
      blocos.push(citacao(dentro));
      continue;
    }

    const primeiro = ITEM.exec(atual);
    if (primeiro) {
      const [, recuo = "", ponto, numero, separador] = primeiro;
      if (numero !== undefined && numero !== "1") desconhecido();
      // Dois espaços além do primeiro item já é lista dentro de lista.
      const doMesmo = (texto: string) => {
        const item = ITEM.exec(texto);
        return item &&
          (item[1] as string).length < recuo.length + 2 &&
          item[2] === ponto &&
          item[4] === separador
          ? item
          : null;
      };
      const itens: string[][] = [];
      while (i < linhas.length) {
        const item = doMesmo(linha(i));
        if (item && !REGUA.test(linha(i))) {
          const texto = item[6] ?? "";
          const espacos = item[5] ?? "";
          if (espacos.length > 4 && texto) desconhecido();
          // Caixa de marcar, ou outro bloco dentro do item.
          if (/^\[[ xX]\](?:[ \t]|$)/.test(texto) || abreBloco(texto) || ITEM.test(texto))
            desconhecido();
          itens.push([texto]);
          i++;
        } else if (EM_BRANCO.test(linha(i))) {
          let n = i;
          while (n < linhas.length && EM_BRANCO.test(linha(n))) n++;
          if (n < linhas.length && doMesmo(linha(n))) i = n;
          // Um segundo parágrafo dentro do item.
          else if (n < linhas.length && /^(?: {2}|\t)/.test(linha(n))) desconhecido();
          else break;
        } else {
          const recuada = /^[ \t]{2}/.test(linha(i));
          const limpa = semRecuo(linha(i));
          if (recuada && (ITEM.test(limpa) || abreBloco(limpa))) desconhecido();
          if (interrompe(linha(i)) || ITEM.test(linha(i))) break;
          (itens.at(-1) as string[]).push(linha(i));
          i++;
        }
      }
      blocos.push({
        type: numero === undefined ? "bullet_list" : "ordered_list",
        items: itens.map((item) => (item.length === 1 && !item[0] ? [] : linhasCorridas(item))),
      });
      continue;
    }

    const paragrafo = [atual];
    let nivel: 1 | 2 | null = null;
    for (i++; i < linhas.length && !EM_BRANCO.test(linha(i)); i++) {
      const sublinhado = SUBLINHADO.exec(linha(i));
      if (sublinhado) {
        nivel = (sublinhado[1] as string).startsWith("=") ? 1 : 2;
        i++;
        break;
      }
      if (interrompe(linha(i))) break;
      if (linha(i).includes("|") && LINHA_DE_TABELA.test(linha(i))) desconhecido();
      paragrafo.push(linha(i));
    }
    const content = linhasCorridas(paragrafo);
    blocos.push(
      nivel ? { type: "heading", level: nivel, content } : { type: "paragraph", content },
    );
  }
  vazios(brancas);
  return blocos;
}

/** O corpo como documento, ou nulo quando há o que o editor não representa. */
export function documentoDoMarkdown(corpo: string): Documento | null {
  if (PROIBIDO.test(corpo)) return null;
  try {
    const documento: Documento = { version: VERSAO_DO_DOCUMENTO, blocks: lerBlocos(corpo) };
    const lido = lerDocumento(escreverDocumento(documento.blocks));
    return "documento" in lido ? documento : null;
  } catch (erro) {
    if (erro instanceof Desconhecido) return null;
    throw erro;
  }
}

// ---------------------------------------------------------------------------------------------
// Do documento para o corpo

type Estilo = "marcas" | "html";

const SINAIS: Record<Estilo, Record<"b" | "i", [string, string]>> = {
  marcas: { b: ["**", "**"], i: ["*", "*"] },
  html: { b: ["<strong>", "</strong>"], i: ["<em>", "</em>"] },
};

const ALFANUMERICO = /[\p{L}\p{N}]/u;

/** Só o que mudaria de sentido ganha a barra; o resto fica como a pessoa escreveu. */
function escapar(texto: string, de: number, ate: number): string {
  let saida = "";
  for (let i = de; i < ate; i++) {
    const c = texto[i] as string;
    const antes = texto[i - 1] ?? "";
    const depois = texto[i + 1] ?? "";
    const precisa =
      "\\*`[]".includes(c) ||
      (c === "_" && !(ALFANUMERICO.test(antes) && ALFANUMERICO.test(depois))) ||
      (c === "<" && /[A-Za-z/!?]/.test(depois)) ||
      (c === "&" && ENTIDADE.test(texto.slice(i, i + 40))) ||
      ((c === "=" || c === "~" || c === "%") && (antes === c || depois === c));
    saida += precisa ? `\\${c}` : c;
  }
  return saida;
}

const escaparDestino = (href: string) =>
  href.replace(/[\\()<>]/g, "\\$&").replace(/&(?=#?[A-Za-z0-9]+;)/g, "\\&");

function escreverCorrido(trechos: Trecho[], estilo: Estilo): string {
  const inteiro = trechos.map((trecho) => trecho.text).join("");
  let saida = "";
  let posicao = 0;
  for (let i = 0; i < trechos.length; ) {
    const { link } = trechos[i] as Trecho;
    const abertas: ("b" | "i")[] = [];
    let grupo = "";
    for (; i < trechos.length && (trechos[i] as Trecho).link === link; i++) {
      const trecho = trechos[i] as Trecho;
      const quer = { b: !!trecho.bold, i: !!trecho.italic };
      const sobra = abertas.findIndex((marca) => !quer[marca]);
      if (sobra >= 0) {
        for (const marca of abertas.splice(sobra).reverse()) grupo += SINAIS[estilo][marca][1];
      }
      for (const marca of ["b", "i"] as const) {
        if (quer[marca] && !abertas.includes(marca)) {
          abertas.push(marca);
          grupo += SINAIS[estilo][marca][0];
        }
      }
      grupo += escapar(inteiro, posicao, posicao + trecho.text.length);
      posicao += trecho.text.length;
    }
    for (const marca of abertas.reverse()) grupo += SINAIS[estilo][marca][1];
    if (link === undefined) saida += grupo;
    else {
      // Um `!` antes do link viraria imagem.
      if (saida.endsWith("!")) saida = `${saida.slice(0, -1)}\\!`;
      saida += `[${grupo}](${escaparDestino(link)})`;
    }
  }
  return saida;
}

/** O primeiro espaço de uma linha vira entidade: solto, o markdown o descarta. */
const semPerderRecuo = (linha: string) =>
  linha.startsWith(" ") ? `&#32;${linha.slice(1)}` : linha.replace(/^\t/, "&#9;");

function escaparComeco(linha: string): string {
  if (/^(?:#{1,6}(?:[ \t]|$)|>|[-+](?:[ \t]|$)|-+[ \t]*$|=+[ \t]*$)/.test(linha))
    return `\\${linha}`;
  if (/^[-|:]/.test(linha) && LINHA_DE_TABELA.test(linha)) return `\\${linha}`;
  return linha.replace(/^(\d{1,9})([.)])(?=[ \t]|$)/, "$1\\$2");
}

/** Dois cifrões que abririam uma fórmula no Obsidian. */
function semFormula(linha: string): string {
  const limpa = linha.replace(/\\./g, "xx");
  return OUTROS_SINAIS.test(limpa) && limpa.includes("$")
    ? linha.replace(/\\.|\$/g, (achado) => (achado === "$" ? "\\$" : achado))
    : linha;
}

function linhasDe(trechos: Trecho[], estilo: Estilo): string[] {
  const linhas = escreverCorrido(trechos, estilo).split("\n");
  return linhas.map((linha) =>
    !linha && linhas.length > 1
      ? "<br>"
      : semFormula(escaparComeco(semPerderRecuo(linha))),
  );
}

function escreverBloco(bloco: Bloco, estilo: Estilo, marcador: number): string[] {
  if (bloco.type === "code") {
    const maior = Math.max(2, ...(bloco.text.match(/`+/g) ?? []).map((acento) => acento.length));
    const cerca = "`".repeat(maior + 1);
    return [cerca, ...(bloco.text ? bloco.text.split("\n") : []), cerca];
  }
  if (bloco.type === "bullet_list" || bloco.type === "ordered_list") {
    return bloco.items.flatMap((item, n) => {
      const sinal =
        bloco.type === "bullet_list"
          ? (["-", "*"][marcador] as string)
          : `${n + 1}${".)"[marcador]}`;
      if (!item.length) return [sinal];
      const recuo = " ".repeat(sinal.length + 1);
      return linhasDe(item, estilo).map((linha, i) => `${i ? recuo : `${sinal} `}${linha}`);
    });
  }
  if (bloco.type === "heading") {
    const linha = semFormula(
      semPerderRecuo(escreverCorrido(bloco.content, estilo).replaceAll("\n", "<br>")),
    ).replace(/(^|[ \t])(#+[ \t]*)$/, "$1\\$2");
    const sinal = "#".repeat(bloco.level);
    return [linha ? `${sinal} ${linha}` : sinal];
  }
  if (bloco.type === "quote") {
    if (!bloco.content.length) return [">"];
    return linhasDe(bloco.content, estilo).map((linha) => `> ${linha}`);
  }
  return bloco.content.length ? linhasDe(bloco.content, estilo) : [""];
}

const normalizado = (bloco: Bloco): Bloco => {
  if (bloco.type === "code") return { type: "code", text: bloco.text };
  if (bloco.type === "bullet_list" || bloco.type === "ordered_list")
    return { type: bloco.type, items: bloco.items.map(juntar) };
  if (bloco.type === "heading")
    return { type: "heading", level: bloco.level, content: juntar(bloco.content) };
  return { type: bloco.type, content: juntar(bloco.content) };
};

const mesmos = (a: Bloco[], b: Bloco[]) => JSON.stringify(a) === JSON.stringify(b);

/** Com `**` e `*` quando dá para ler de volta; com as etiquetas quando não dá. */
function blocoFiel(bloco: Bloco, marcador: number): string[] {
  const marcas = escreverBloco(bloco, "marcas", marcador);
  if (bloco.type === "code" || (bloco.type === "paragraph" && !bloco.content.length)) return marcas;
  try {
    if (mesmos(lerBlocos(`${marcas.join("\n")}\n`).map(normalizado), [bloco])) return marcas;
  } catch (erro) {
    if (!(erro instanceof Desconhecido)) throw erro;
  }
  return escreverBloco(bloco, "html", marcador);
}

/**
 * O documento como corpo de um `.md`. Nulo quando não há como escrevê-lo e lê-lo de volta igual:
 * nada é gravado pela metade.
 */
export function markdownDoDocumento(documento: Documento): string | null {
  const blocos = documento.blocks.map(normalizado);
  const linhas: string[] = [];
  /** Duas listas seguidas trocam de sinal, senão o markdown as lê como uma. */
  let lista: { tipo: Bloco["type"]; marcador: number } | null = null;
  let houve = false;
  for (const bloco of blocos) {
    if (bloco.type === "paragraph" && !bloco.content.length) {
      linhas.push("");
      continue;
    }
    const ehLista = bloco.type === "bullet_list" || bloco.type === "ordered_list";
    const marcador: number = lista?.tipo === bloco.type ? 1 - lista.marcador : 0;
    lista = ehLista ? { tipo: bloco.type, marcador } : null;
    if (houve) linhas.push("");
    houve = true;
    linhas.push(...blocoFiel(bloco, marcador));
  }
  const corpo = linhas.length ? `${linhas.join("\n")}\n` : "";
  const volta = documentoDoMarkdown(corpo);
  return volta && mesmos(volta.blocks.map(normalizado), blocos) ? corpo : null;
}
