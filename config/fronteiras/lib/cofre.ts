import {
  isBinaryExpression,
  isCallExpression,
  isComputedPropertyName,
  isElementAccessExpression,
  isFunctionDeclaration,
  isIdentifier,
  isImportDeclaration,
  isNamedImports,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isShorthandPropertyAssignment,
  isStringLiteralLikeNode,
  isTemplateExpression,
  isVariableDeclaration,
  type Node,
  SyntaxKind,
} from "typescript/ast";
import { CODIGO, ler } from "./arquivos.ts";
import { arvoreDe } from "./typescript.ts";

const INSCRICOES = new Set([
  "busca",
  "bloco",
  "blocos",
  "vinculo",
  "vinculos",
  "vinculaveis",
  "copia",
  "capacidade",
  "capacidades",
  "acompanha",
  "acompanhamento",
  "contador",
  "trabalho",
  "aviso",
  "avisos",
  "assistente",
]);
const COFRE = /^modules\/cofre\//;
const TESTE = /\/tests\/|\.test\.[cm]?[jt]sx?$/;
const MIGRACOES = new Set([
  "infra/banco/migracoes/202612261160_configura_cofre.sql",
  "infra/banco/migracoes/202612270010_itens_do_cofre.sql",
]);
const TABELA = "((?:vaults|vault_retired_ids|vault_items))";
const QUALIFICADA = `(?:["]?public["]?\\s*\\.\\s*)?["]?${TABELA}["]?`;
const TABELA_LITERAL = new RegExp(
  `^${QUALIFICADA}(?:\\s+(?:as\\s+)?\\w+|\\s*\\.\\s*"?\\w+"?)?$`,
  "i",
);
const NO_SQL = new RegExp(
  `\\b(?:from|join|update|into|references|table|truncate|on|using)\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?${QUALIFICADA}(?![\\w])`,
  "gi",
);
const LISTA_SQL =
  /\bfrom\s+([^;]+?)(?=\b(?:where|join|group|order|having|limit|returning)\b|;|$)/gi;
const ITEM_SQL = new RegExp(`^\\s*(?:only\\s+)?${QUALIFICADA}(?![\\w])`, "i");
const CAMINHO_DO_COFRE = /(?:^|\/)cofre(?:\/|$)/;
const OPERACOES = new Set([
  "situacaoDoCofre",
  "configurarCofre",
  "confirmarCofre",
  "abrirCofrePorSenha",
  "abrirCofrePorRecuperacao",
  "pedirPasseDoCofre",
  "bloquearCofre",
  "listarItensDoCofre",
  "criarItemDoCofre",
  "editarItemDoCofre",
  "recomecarCofre",
  "trocarCofrePorSenha",
  "trocarCofrePorRecuperacao",
]);

function semComentariosSql(fonte: string): string {
  return fonte.replace(
    /'(?:''|\\[\s\S]|[^'])*'|"(?:[^"]|"")*"|\/\*[\s\S]*?\*\/|--[^\r\n]*/g,
    (trecho) => (/^(?:\/\*|--)/.test(trecho) ? " " : trecho),
  );
}

function tabelasNaMigracao(fonte: string): string[] {
  const sql = semComentariosSql(fonte);
  const tabelas = [...sql.matchAll(new RegExp(`\\b${TABELA}\\b`, "gi"))].flatMap(
    ([, tabela]) => tabela?.toLowerCase() ?? [],
  );
  const comandosDeEsquema =
    /\b(?:grant|revoke)\b[^;]+?\bon\s+all\s+tables\s+in\s+schema\s+([^;]+?)\s+(?:to|from)\b|\bdrop\s+schema\s+(?:if\s+exists\s+)?([^;]+?)(?=\s+(?:cascade|restrict)\b|;|$)|\balter\s+default\s+privileges\b[^;]+?\bin\s+schema\s+([^;]+?)\s+(?:grant|revoke)\b/gi;
  for (const [, permissao, exclusao, padrao] of sql.matchAll(comandosDeEsquema)) {
    const esquemas = permissao ?? exclusao ?? padrao ?? "";
    if (/(?:^|,)\s*(?:public|"public")\s*(?=,|$)/i.test(esquemas)) tabelas.push("vaults");
  }
  return [...new Set(tabelas)];
}

function nomesNoSql(fonte: string): string[] {
  const sql = semComentariosSql(fonte);
  const nomes = [...sql.matchAll(NO_SQL)].map((achado) => achado[1]);
  for (const [, lista] of sql.matchAll(LISTA_SQL)) {
    for (const tabela of lista?.split(",").slice(1) ?? []) nomes.push(ITEM_SQL.exec(tabela)?.[1]);
  }
  return nomes.flatMap((nome) => (nome ? [nome.toLowerCase()] : []));
}

function conferirArquivo(arquivo: string, fonte: string): string[] {
  const doCofre = COFRE.test(arquivo);
  if (arquivo.endsWith(".sql")) return MIGRACOES.has(arquivo) ? [] : tabelasNaMigracao(fonte);
  if (doCofre && arquivo.endsWith(".json")) {
    const chaves = [...fonte.matchAll(/"([^"]+)"\s*:/g)].map((achado) => achado[1] ?? "");
    return chaves.filter((nome) => INSCRICOES.has(nome.toLowerCase()));
  }
  if (!CODIGO.test(arquivo)) return [];
  const daCasca = arquivo.startsWith("apps/");
  const alvos = new Set<string>();
  const constantes = new Map<string, Node>();
  const importadosDoCofre = new Set<string>();
  const criadoresDeRequire = new Set(["createRequire"]);
  const arvore = arvoreDe(arquivo, fonte);

  function lerDeclaracoes(no: Node) {
    if (isVariableDeclaration(no) && isIdentifier(no.name) && no.initializer) {
      constantes.set(no.name.text, no.initializer);
    }
    if (isFunctionDeclaration(no) && no.name && no.body) {
      constantes.set(no.name.text, no.body);
    }
    if (isImportDeclaration(no) && isStringLiteralLikeNode(no.moduleSpecifier)) {
      const { text: caminho } = no.moduleSpecifier;
      const vinculos = no.importClause?.namedBindings;
      if (CAMINHO_DO_COFRE.test(caminho)) {
        if (no.importClause?.name) importadosDoCofre.add(no.importClause.name.text);
        if (vinculos && isNamedImports(vinculos)) {
          for (const { name } of vinculos.elements) importadosDoCofre.add(name.text);
        } else if (vinculos) importadosDoCofre.add(vinculos.name.text);
      }
      if (
        (caminho === "node:module" || caminho === "module") &&
        vinculos &&
        isNamedImports(vinculos)
      ) {
        for (const { name, propertyName } of vinculos.elements) {
          if ((propertyName ?? name).text === "createRequire") criadoresDeRequire.add(name.text);
        }
      }
    }
    no.forEachChild(lerDeclaracoes);
  }

  function textoDe(no: Node | undefined, vistos = new Set<Node>()): string | undefined {
    if (!no || vistos.has(no)) return;
    if (isStringLiteralLikeNode(no)) return no.text;
    const adiante = new Set(vistos).add(no);
    if (isIdentifier(no)) return textoDe(constantes.get(no.text), adiante);
    if (isParenthesizedExpression(no)) return textoDe(no.expression, adiante);
    if (isBinaryExpression(no) && no.operatorToken.kind === SyntaxKind.PlusToken) {
      const esquerda = textoDe(no.left, adiante);
      const direita = textoDe(no.right, adiante);
      if (esquerda !== undefined && direita !== undefined) return esquerda + direita;
    }
    if (isTemplateExpression(no)) {
      return no.templateSpans.reduce(
        (texto, parte) => texto + (textoDe(parte.expression, adiante) ?? "?") + parte.literal.text,
        no.head.text,
      );
    }
  }

  function nomeDe(no: Node | undefined): string | undefined {
    if (!no) return;
    if (isIdentifier(no) || isStringLiteralLikeNode(no)) return no.text;
    if (isComputedPropertyName(no)) return textoDe(no.expression);
  }

  function nomeAtribuido(no: Node): string | undefined {
    if (isPropertyAccessExpression(no)) return nomeDe(no.name);
    if (isElementAccessExpression(no)) return textoDe(no.argumentExpression);
  }

  function inscricao(nome: string | undefined) {
    if (nome && INSCRICOES.has(nome.toLowerCase())) alvos.add(nome);
  }

  function citaCofre(
    no: Node | undefined,
    vinculos: ReadonlySet<string>,
    vistos = new Set<Node>(),
  ): boolean {
    if (!no || vistos.has(no)) return false;
    vistos.add(no);
    const texto = textoDe(no);
    if (texto && (texto === "cofre" || texto === "/cofre" || OPERACOES.has(texto))) return true;
    if (isCallExpression(no) && no.expression.kind === SyntaxKind.ImportKeyword) {
      const caminho = textoDe(no.arguments[0]);
      if (caminho && CAMINHO_DO_COFRE.test(caminho)) return true;
    }
    if (isIdentifier(no)) {
      return vinculos.has(no.text) || citaCofre(constantes.get(no.text), vinculos, vistos);
    }
    return Boolean(no.forEachChild((filho) => citaCofre(filho, vinculos, vistos) || undefined));
  }

  function carregaModulo(no: Node): boolean {
    if (no.kind === SyntaxKind.ImportKeyword) return true;
    if (isIdentifier(no) && no.text === "require") return true;
    const origem = isIdentifier(no) ? constantes.get(no.text) : no;
    return Boolean(
      origem &&
        isCallExpression(origem) &&
        isIdentifier(origem.expression) &&
        criadoresDeRequire.has(origem.expression.text),
    );
  }

  function visitar(no: Node) {
    if (isObjectLiteralExpression(no)) {
      const registroDoCofre =
        daCasca &&
        no.properties.some(
          (p) =>
            isPropertyAssignment(p) &&
            nomeDe(p.name) === "id" &&
            textoDe(p.initializer) === "cofre",
        );
      for (const propriedade of no.properties) {
        const nome = "name" in propriedade ? nomeDe(propriedade.name) : undefined;
        const valor = isPropertyAssignment(propriedade)
          ? propriedade.initializer
          : isShorthandPropertyAssignment(propriedade)
            ? propriedade.name
            : undefined;
        if (doCofre) inscricao(nome);
        else if (nome === "acompanha" && citaCofre(valor, importadosDoCofre)) {
          alvos.add("acompanha: cofre");
        } else if (
          daCasca &&
          nome &&
          ["bloco", "contador", "acompanhamento"].includes(nome.toLowerCase())
        ) {
          if (registroDoCofre || citaCofre(valor, importadosDoCofre)) alvos.add(nome);
        }
      }
    }
    if (isBinaryExpression(no) && no.operatorToken.kind === SyntaxKind.EqualsToken) {
      const nome = nomeAtribuido(no.left);
      if (doCofre) inscricao(nome);
      else if (nome === "acompanha" && citaCofre(no.right, importadosDoCofre))
        alvos.add("acompanha: cofre");
    }
    if (doCofre && isPropertyDeclaration(no)) inscricao(nomeDe(no.name));
    if (!doCofre) {
      if (isStringLiteralLikeNode(no) || isTemplateExpression(no) || isBinaryExpression(no)) {
        const texto = textoDe(no) ?? "";
        const tabela = TABELA_LITERAL.exec(texto)?.[1];
        if (tabela) alvos.add(tabela.toLowerCase());
        for (const nome of nomesNoSql(texto)) alvos.add(nome);
        if (!daCasca && OPERACOES.has(texto)) alvos.add(texto);
      }
      if (!daCasca && isCallExpression(no) && carregaModulo(no.expression)) {
        const caminho = textoDe(no.arguments[0]);
        if (caminho && CAMINHO_DO_COFRE.test(caminho)) alvos.add(caminho);
      }
    }
    no.forEachChild(visitar);
  }

  lerDeclaracoes(arvore);
  visitar(arvore);
  return [...alvos];
}

export function conferirCofre(raiz: string, arquivos: readonly string[]) {
  return arquivos
    .filter(
      (arquivo) =>
        !TESTE.test(arquivo) &&
        /^(?:modules|packages|apps|infra)\//.test(arquivo) &&
        (CODIGO.test(arquivo) ||
          arquivo.endsWith(".sql") ||
          (COFRE.test(arquivo) && arquivo.endsWith(".json"))),
    )
    .flatMap((arquivo) =>
      conferirArquivo(arquivo, ler(raiz, arquivo)).map((alvo) => ({
        regra: "cofre-isolado",
        arquivo,
        alvo,
      })),
    );
}
