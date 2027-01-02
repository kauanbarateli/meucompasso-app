import {
  isCallExpression,
  isElementAccessExpression,
  isExportDeclaration,
  isIdentifier,
  isImportDeclaration,
  isInterfaceDeclaration,
  isNewExpression,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isStringLiteralLikeNode,
  isTemplateHead,
  isTypeAliasDeclaration,
  isTypeNode,
  type Node,
  SyntaxKind,
} from "typescript/ast";
import { arvoreDe } from "./typescript.ts";

export interface Usos {
  /** Relógio, fuso da máquina, rede, acaso e armazenamento. */
  impuros: string[];
  /** Nome de fuso escrito em uma string. */
  fusos: string[];
  /** Uso de `process` ou outra leitura de variável de ambiente. */
  ambiente: string[];
}

// O nó da árvore nativa expõe os filhos por campos que mudam com o tipo dele.
// biome-ignore lint/suspicious/noExplicitAny: cada campo é conferido antes do uso.
type Qualquer = any;

const GLOBAIS_IMPUROS = new Set([
  "EventSource",
  "WebSocket",
  "XMLHttpRequest",
  "crypto",
  "fetch",
  "indexedDB",
  "localStorage",
  "sessionStorage",
]);
const CAMINHOS_IMPUROS =
  /^(Date\.now|performance\.now|Temporal\.Now|Math\.random|navigator\.sendBeacon)(\.|$)/;
const AMBIENTE = /^((Bun|Deno|import\.meta)\.env)(\.|$)/;
const PROCESSO = /^(node:)?process$/;
const FUSO = /(Africa|America|Asia|Atlantic|Australia|Europe|Pacific)\/[A-Za-z_]+/;
/** Valem para número e data, e sem tipos não dá para saber qual: viram convenção. */
export const LOCALIZADOS = /^toLocale(Date|Time)?String$/;
/** Métodos de Date que respondem no fuso de quem executa. */
const NO_FUSO_DA_MAQUINA =
  /^((get|set)(FullYear|Month|Date|Day|Hours|Minutes|Seconds|Milliseconds)|getTimezoneOffset|toDateString|toTimeString)$/;

/** Tira parênteses, `!`, `as` e `satisfies`, que não mudam o valor. */
function semCasca(no: Qualquer): Qualquer {
  const casca = [
    SyntaxKind.ParenthesizedExpression,
    SyntaxKind.NonNullExpression,
    SyntaxKind.AsExpression,
    SyntaxKind.SatisfiesExpression,
  ];
  return casca.includes(no.kind) ? semCasca(no.expression) : no;
}

/** `globalThis.process["env"]` vira "process.env". Nulo quando não é um nome. */
function caminhoDe(expressao: Qualquer): string | null {
  const no = semCasca(expressao);
  if (isIdentifier(no)) return no.text;
  if (no.kind === SyntaxKind.MetaProperty) return "import.meta";
  let dono: string | null;
  let nome: string;
  if (isPropertyAccessExpression(no)) {
    dono = caminhoDe(no.expression);
    nome = (no.name as Qualquer).text;
  } else if (isElementAccessExpression(no)) {
    dono = caminhoDe(no.expression);
    const chave = no.argumentExpression as Qualquer;
    nome = chave && isStringLiteralLikeNode(chave) ? (chave as Qualquer).text : "[…]";
  } else {
    return null;
  }
  if (dono === null) return null;
  return /^(globalThis|window|self)$/.test(dono) ? nome : `${dono}.${nome}`;
}

function ehUndefined(no: Qualquer): boolean {
  return no.kind === SyntaxKind.VoidExpression || (isIdentifier(no) && no.text === "undefined");
}

/**
 * Só é recusado o que se vê que está sem fuso. Opções em variável ou com `...`
 * são uso comum e ficam para a revisão de código.
 */
function semFuso(chamada: Qualquer): boolean {
  const argumentos = [...(chamada.arguments ?? [])] as Qualquer[];
  if (argumentos.some((argumento) => argumento.kind === SyntaxKind.SpreadElement)) return false;
  if (!argumentos[1]) return true;
  const opcoes = semCasca(argumentos[1]);
  if (!isObjectLiteralExpression(opcoes)) return ehUndefined(opcoes);

  let falta = true;
  for (const propriedade of [...(opcoes as Qualquer).properties] as Qualquer[]) {
    const { kind, name, initializer } = propriedade;
    if (kind === SyntaxKind.SpreadAssignment || name?.kind === SyntaxKind.ComputedPropertyName) {
      falta = false;
    } else if (name?.text === "timeZone") {
      falta = initializer !== undefined && ehUndefined(semCasca(initializer));
    }
  }
  return falta;
}

/** O identificador mais à esquerda: `a` em `a.b["c"]`. */
function raizDe(expressao: Qualquer): string | null {
  const no = semCasca(expressao);
  if (isIdentifier(no)) return no.text;
  if (isPropertyAccessExpression(no) || isElementAccessExpression(no)) return raizDe(no.expression);
  return null;
}

/** Os nomes de `x`, `{ a, b: x }` ou `[x]`. */
function nomesDe(alvo: Qualquer): string[] {
  if (!alvo) return [];
  if (isIdentifier(alvo)) return [alvo.text];
  return [...alvo.elements].flatMap((elemento: Qualquer) => nomesDe(elemento.name));
}

/**
 * Os nomes que este trecho declara. Quem recebe `fetch` por parâmetro ou chama
 * uma variável de `process` não está usando o global.
 */
function declaradosEm(no: Qualquer): string[] {
  const daLista = (lista: Qualquer) =>
    lista?.declarations
      ? [...lista.declarations].flatMap((declaracao: Qualquer) => nomesDe(declaracao.name))
      : [];
  const nomes: string[] = [];
  for (const parametro of [...(no.parameters ?? [])] as Qualquer[]) {
    nomes.push(...nomesDe(parametro.name));
  }
  if (no.kind === SyntaxKind.FunctionExpression) nomes.push(...nomesDe(no.name));
  if (no.kind === SyntaxKind.CatchClause) nomes.push(...nomesDe(no.variableDeclaration?.name));
  nomes.push(...daLista(no.initializer));
  for (const instrucao of [...(no.statements ?? [])] as Qualquer[]) {
    nomes.push(...daLista(instrucao.declarationList));
    if (isImportDeclaration(instrucao)) {
      const clausula = (instrucao as Qualquer).importClause;
      const ligacoes = clausula?.namedBindings;
      nomes.push(...nomesDe(clausula?.name));
      if (ligacoes?.name) nomes.push(ligacoes.name.text);
      for (const item of [...(ligacoes?.elements ?? [])] as Qualquer[]) nomes.push(item.name.text);
    } else if (
      instrucao.kind === SyntaxKind.FunctionDeclaration ||
      instrucao.kind === SyntaxKind.ClassDeclaration
    ) {
      nomes.push(...nomesDe(instrucao.name));
    }
  }
  return nomes;
}

export function usosDe(caminho: string, codigo: string): Usos {
  const impuros = new Set<string>();
  const fusos = new Set<string>();
  const ambiente = new Set<string>();
  /** Nomes declarados em algum escopo que contém o nó em visita. */
  const locais: string[] = [];
  const ehLocal = (nome: string | null) => nome !== null && locais.includes(nome);

  function conferirNome(nome: string) {
    if (nome === "process") ambiente.add(nome);
    const lido = AMBIENTE.exec(nome)?.[1];
    if (lido) ambiente.add(lido);
    const impuro = CAMINHOS_IMPUROS.exec(nome)?.[1];
    if (impuro) impuros.add(impuro);
    if (GLOBAIS_IMPUROS.has(nome)) impuros.add(nome);
  }

  function conferirChamada(chamada: Qualquer) {
    const global = !ehLocal(raizDe(chamada.expression));
    const nome = global ? (caminhoDe(chamada.expression) ?? "") : "";
    const quantos = chamada.arguments?.length ?? 0;
    if (isNewExpression(chamada) && nome === "Date") {
      if (quantos === 0) impuros.add("new Date()");
      if (quantos > 1) impuros.add("new Date(ano, mês)");
    }
    if (isCallExpression(chamada) && nome === "Date") impuros.add("Date()");
    if (nome === "Intl.DateTimeFormat" && semFuso(chamada)) {
      impuros.add("Intl.DateTimeFormat sem timeZone");
    }
    const alvo = semCasca(chamada.expression);
    let metodo = "";
    if (isPropertyAccessExpression(alvo)) metodo = (alvo.name as Qualquer).text;
    else if (isElementAccessExpression(alvo))
      metodo = (alvo.argumentExpression as Qualquer).text ?? "";
    if (LOCALIZADOS.test(metodo) || NO_FUSO_DA_MAQUINA.test(metodo)) impuros.add(metodo);

    const primeiro = chamada.arguments?.[0];
    const carrega = nome === "require" || chamada.expression.kind === SyntaxKind.ImportKeyword;
    if (carrega && primeiro && PROCESSO.test(primeiro.text ?? "")) ambiente.add("node:process");
  }

  /** `const { env } = process` e `const { now } = Date`. */
  function conferirDesmonte(no: Qualquer) {
    if (!no.name || !no.initializer || !isObjectBindingPattern(no.name)) return;
    const origem = caminhoDe(no.initializer);
    if (origem === null || ehLocal(raizDe(no.initializer))) return;
    const dono = /^(globalThis|window|self)$/.test(origem) ? "" : `${origem}.`;
    for (const elemento of [...(no.name as Qualquer).elements] as Qualquer[]) {
      if (elemento.dotDotDotToken) continue;
      conferirNome(`${dono}${(elemento.propertyName ?? elemento.name).text}`);
    }
  }

  /** Um identificador que é valor, e não o nome de uma propriedade ou declaração. */
  function ehReferencia(no: Qualquer, pai: Qualquer): boolean {
    if (pai.kind === SyntaxKind.ShorthandPropertyAssignment) return true;
    return ![pai.name, pai.propertyName].some(
      (nome: Qualquer) => nome && nome.pos === no.pos && nome.end === no.end,
    );
  }

  function visitar(no: Node, pai: Qualquer) {
    // Tipo não executa nada.
    if (isTypeNode(no) || isInterfaceDeclaration(no) || isTypeAliasDeclaration(no)) return;
    const atual = no as Qualquer;

    if (isImportDeclaration(no) || isExportDeclaration(no)) {
      const de = atual.moduleSpecifier?.text;
      if (de && PROCESSO.test(de)) ambiente.add("node:process");
      if (isImportDeclaration(no)) return;
    }
    if (no.kind === SyntaxKind.ExternalModuleReference) {
      if (PROCESSO.test(atual.expression?.text ?? "")) ambiente.add("node:process");
    }
    const declarados = declaradosEm(atual);
    locais.push(...declarados);
    if (isPropertyAccessExpression(no) || isElementAccessExpression(no)) {
      const nome = ehLocal(raizDe(no)) ? null : caminhoDe(no);
      if (nome) conferirNome(nome);
    }
    if (isCallExpression(no) || isNewExpression(no)) conferirChamada(atual);
    conferirDesmonte(atual);
    if (isIdentifier(no) && ehReferencia(no, pai) && !ehLocal(no.text)) {
      if (GLOBAIS_IMPUROS.has(no.text)) impuros.add(no.text);
      if (no.text === "process") ambiente.add(no.text);
    }
    if (isStringLiteralLikeNode(no) || isTemplateHead(no)) {
      const fuso = FUSO.exec(atual.text)?.[0];
      if (fuso) fusos.add(fuso);
    }
    no.forEachChild((filho) => {
      visitar(filho, no);
    });
    locais.length -= declarados.length;
  }

  const raiz = arvoreDe(caminho, codigo);
  visitar(raiz, raiz);
  return { impuros: [...impuros], fusos: [...fusos], ambiente: [...ambiente] };
}
