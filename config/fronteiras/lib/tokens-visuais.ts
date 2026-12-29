import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  isComputedPropertyName,
  isJsxAttribute,
  isJsxExpression,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isSpreadAssignment,
  isStringLiteral,
  type Node,
} from "typescript/ast";
import { ler } from "./arquivos.ts";
import { arvoreDe } from "./typescript.ts";

const AREA = /^(?:apps|modules)\/|^packages\/ui\//;
// Apenas propriedades que organizam caixas ou sua posição podem usar medidas livres.
const LAYOUT =
  /^(?:display|position|inset(?:-[\w-]+)?|top|right|bottom|left|(?:min-|max-)?(?:width|height)|(?:min-|max-)?(?:inline|block)-size|box-sizing|aspect-ratio|overflow(?:-[xy])?|float|clear|(?:align|justify|place)-(?:items|content|self)|flex(?:-[\w-]+)?|grid(?:-[\w-]+)?|order|z-index|transform(?:-[\w-]+)?|object-(?:fit|position)|clip-path|pointer-events|visibility|white-space|text-align|vertical-align)$/;

type Declaracao = [string, string, boolean];
function declaracoes(css: string): Declaracao[] {
  const itens: Declaracao[] = [];
  const texto = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let trecho = "",
    parenteses = 0,
    aspas = "",
    escapado = false;
  const forcas: boolean[] = [];
  const guardar = () => {
    const achado = trecho.match(/^\s*((?:[\w-]|\\(?:[\da-f]{1,6}\s?|.))+)\s*:\s*([\s\S]*?)\s*$/i);
    if (achado?.[1] && achado[2]) {
      const propriedade = achado[1].replace(
        /\\(?:([\da-f]{1,6})\s?|(.))/gi,
        (_texto, hexadecimal: string | undefined, simples: string | undefined) =>
          hexadecimal ? String.fromCodePoint(Number.parseInt(hexadecimal, 16)) : (simples ?? ""),
      );
      itens.push([propriedade.toLowerCase(), achado[2], forcas.some(Boolean)]);
    }
    trecho = "";
  };
  for (const caractere of texto) {
    if (aspas) {
      trecho += caractere;
      if (escapado) escapado = false;
      else if (caractere === "\\") escapado = true;
      else if (caractere === aspas) aspas = "";
      continue;
    }
    if (caractere === '"' || caractere === "'") {
      aspas = caractere;
      trecho += caractere;
      continue;
    }
    if (caractere === "(") parenteses++;
    if (caractere === ")") parenteses--;
    if (parenteses === 0 && caractere === "{") {
      forcas.push(/@media\s*\(\s*forced-colors\s*:\s*active\s*\)/i.test(trecho));
      trecho = "";
      continue;
    }
    if (parenteses === 0 && caractere === ";") {
      guardar();
      continue;
    }
    if (parenteses === 0 && caractere === "}") {
      guardar();
      forcas.pop();
      continue;
    }
    trecho += caractere;
  }
  guardar();
  return itens;
}

function permitido(
  propriedade: string,
  valor: string,
  nomes: Set<string>,
  forcas: boolean,
): boolean {
  const palavrasLivres: Record<string, RegExp> = {
    "overflow-wrap": /^(?:normal|break-word|anywhere|inherit|initial|unset)$/i,
    "word-break":
      /^(?:normal|break-all|keep-all|break-word|auto-phrase|manual|inherit|initial|unset)$/i,
    "text-overflow": /^(?:clip|ellipsis|inherit|initial|unset)$/i,
    cursor:
      /^(?:auto|default|none|context-menu|help|pointer|progress|wait|cell|crosshair|text|vertical-text|alias|copy|move|no-drop|not-allowed|grab|grabbing|all-scroll|col-resize|row-resize|n-resize|e-resize|s-resize|w-resize|ne-resize|nw-resize|se-resize|sw-resize|ew-resize|ns-resize|nesw-resize|nwse-resize|zoom-in|zoom-out|inherit|initial|unset)$/i,
    isolation: /^(?:auto|isolate|inherit|initial|unset)$/i,
    "border-collapse": /^(?:collapse|separate|inherit|initial|unset)$/i,
    "color-scheme": /^(?:normal|light|dark|light dark|dark light|inherit|initial|unset)$/i,
    "background-size": /^(?:auto|cover|contain|inherit|initial|unset)(?:\s+auto)?$/i,
    "overscroll-behavior":
      /^(?:auto|contain|none|inherit|initial|unset)(?:\s+(?:auto|contain|none))?$/i,
    "overscroll-behavior-x": /^(?:auto|contain|none|inherit|initial|unset)$/i,
    "overscroll-behavior-y": /^(?:auto|contain|none|inherit|initial|unset)$/i,
    opacity: /^(?:0|1|inherit|initial|unset)$/i,
    content: /^(?:""|''|none|normal|inherit|initial|unset)$/i,
  };
  if (palavrasLivres[propriedade]?.test(valor.trim())) return true;
  if (
    /^(?:border(?:-(?:inline|block|left|right|top|bottom|inline-start|inline-end|block-start|block-end))?-style|outline-style|text-decoration-style)$/.test(
      propriedade,
    ) &&
    /^(?:none|hidden|solid|double|dotted|dashed|wavy|groove|ridge|inset|outset|inherit|initial|unset)$/i.test(
      valor.trim(),
    )
  )
    return true;
  const exigeToken =
    /^(?:--|background|border|outline|font|color|fill|stroke|filter|backdrop-filter|opacity|transition|animation|text-decoration|text-emphasis|column-rule|mask|box-shadow|text-shadow)|(?:^|-)(?:color|fill|stroke|shadow|radius|font|spacing|gap|margin|padding|width|height|size|inset|offset|duration|delay)(?:-|$)/i;
  if (!exigeToken.test(propriedade) && /^[a-z][\w-]*(?:\s+[a-z][\w-]*)*$/i.test(valor.trim()))
    return true;
  const calculado = /\b(?:calc|min|max|clamp)\s*\(/i.test(valor);
  let invalido = false;
  let resto = valor;
  let anterior: string;
  do {
    anterior = resto;
    resto = resto.replace(
      /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/gi,
      (_expressao, nome: string, reserva: string | undefined) => {
        if (nome.startsWith("--mc-")) {
          if (/^(?:--mc-cor-|--mc-n-)/i.test(nome) || !nomes.has(nome)) invalido = true;
        } else if (!calculado) invalido = true;
        if (reserva && !permitido(propriedade, reserva, nomes, forcas)) invalido = true;
        return " ";
      },
    );
  } while (resto !== anterior);
  if (/var\s*\(/i.test(resto)) invalido = true;
  if (invalido) return false;
  if (LAYOUT.test(propriedade) && !/^grid-(?:row-|column-)?gap$/.test(propriedade)) return true;
  resto = resto.replace(/\benv\(\s*safe-area-inset-(?:top|right|bottom|left)\s*\)/gi, " ");
  resto = resto.replace(/\b(?:calc|min|max|clamp|blur)\s*\(/gi, "(");
  if (calculado) resto = resto.replace(/(?:^|[\s,/(+*-])1%(?=$|[\s,/) +*-])/g, " ");
  resto = resto.replace(/\b(?:auto|none|inherit|unset|currentcolor|transparent)\b/gi, " ");
  resto = resto.replace(/(?:^|[\s,/(+*-])(?:0|100%)(?=$|[\s,/) +*-])/g, " ");
  if (/radius/.test(propriedade)) resto = resto.replace(/\b50%/g, " ");
  if (forcas)
    resto = resto.replace(
      /\b(?:Canvas|CanvasText|LinkText|VisitedText|ActiveText|ButtonFace|ButtonText|ButtonBorder|Field|FieldText|Highlight|HighlightText|SelectedItem|SelectedItemText|Mark|MarkText|GrayText|AccentColor|AccentColorText)\b/gi,
      " ",
    );
  if (propriedade === "font-variant-numeric")
    resto = resto.replace(
      /\b(?:normal|ordinal|slashed-zero|lining-nums|oldstyle-nums|proportional-nums|tabular-nums|diagonal-fractions|stacked-fractions)\b/gi,
      " ",
    );
  if (propriedade === "text-decoration" || propriedade === "text-decoration-line")
    resto = resto.replace(
      /\b(?:underline|overline|line-through|blink|solid|double|dotted|dashed|wavy)\b/gi,
      " ",
    );
  if (/^(?:border(?:-(?:top|right|bottom|left))?|outline)$/.test(propriedade))
    resto = resto.replace(/\b(?:solid|dashed|dotted|double)\b/gi, " ");
  if (propriedade === "transition" || propriedade === "animation") {
    const reservadas = new Set([
      "ease",
      "ease-in",
      "ease-out",
      "ease-in-out",
      "linear",
      "step-start",
      "step-end",
    ]);
    resto = resto.replace(/\b(?:infinite|normal|forwards|backwards|both|running|paused)\b/gi, " ");
    return resto
      .split(/[\s,]+/)
      .filter(Boolean)
      .every((nome) => /^[a-z_][\w-]*$/i.test(nome) && !reservadas.has(nome.toLowerCase()));
  }
  if (calculado) resto = resto.replace(/(?:^|[\s,(+*\-/])\d+(?:\.\d+)?(?=$|[\s,)+*\-/])/g, " ");
  return /^[\s,/()+*-]*$/.test(resto);
}

function estilosJsx(caminho: string, codigo: string, nomes: Set<string>): string[] {
  const fonte = arvoreDe(caminho, codigo);
  const erros: string[] = [];
  function visitar(no: Node): void {
    if (isStringLiteral(no)) {
      if (/var\(\s*--mc-(?:cor|n)-/i.test(no.text)) erros.push("primitivo");
      for (const referencia of no.text.matchAll(/var\(\s*(--mc-[\w-]+)/g))
        if (!nomes.has(referencia[1] as string)) erros.push("token inexistente");
    }
    if (isJsxAttribute(no)) {
      const atributo = no.name.getText(fonte);
      const abertura = no.parent.parent;
      const elementoSvg =
        (isJsxOpeningElement(abertura) || isJsxSelfClosingElement(abertura)) &&
        /^(?:svg|g|path|circle|ellipse|line|polyline|polygon|rect|text|tspan|defs|linearGradient|radialGradient|stop|mask|clipPath|pattern|symbol|use)$/i.test(
          abertura.tagName.getText(fonte),
        );
      if (
        elementoSvg &&
        ["fill", "stroke", "stopColor", "color", "strokeWidth"].includes(atributo)
      ) {
        const inicial = no.initializer;
        const expressao = inicial && isJsxExpression(inicial) ? inicial.expression : inicial;
        const texto =
          expressao &&
          (isStringLiteral(expressao) ||
            isNoSubstitutionTemplateLiteral(expressao) ||
            isNumericLiteral(expressao))
            ? expressao.text
            : undefined;
        const propriedade = atributo.replace(/[A-Z]/g, (letra) => `-${letra.toLowerCase()}`);
        if (texto === undefined || !permitido(propriedade, texto, nomes, false))
          erros.push(`svg.${atributo}`);
      }
    }
    if (isJsxAttribute(no) && no.name.getText(fonte) === "style") {
      const valor =
        no.initializer && isJsxExpression(no.initializer) ? no.initializer.expression : undefined;
      if (!valor || !isObjectLiteralExpression(valor)) erros.push("style externo");
      else
        for (const propriedade of valor.properties) {
          if (isSpreadAssignment(propriedade)) {
            erros.push("style espalhado");
            continue;
          }
          if (!isPropertyAssignment(propriedade)) {
            erros.push("style externo");
            continue;
          }
          let nome: string;
          if (isComputedPropertyName(propriedade.name)) {
            if (!isStringLiteral(propriedade.name.expression)) {
              erros.push("style externo");
              continue;
            }
            nome = propriedade.name.expression.text;
          } else nome = propriedade.name.getText(fonte).replace(/^["']|["']$/g, "");
          if (!nome.startsWith("--") || nome.startsWith("--mc-")) erros.push(`style.${nome}`);
        }
    }
    no.forEachChild(visitar);
  }
  visitar(fonte);
  return erros;
}

export function conferirTokensVisuais(raiz: string, arquivos: string[]) {
  const caminhoTokens = "packages/ui/tokens.css";
  const tokens = existsSync(join(raiz, caminhoTokens)) ? ler(raiz, caminhoTokens) : "";
  const fonteTokens = tokens.replace(/\/\*[\s\S]*?\*\//g, "");
  const nomes = new Set(
    [...fonteTokens.matchAll(/(--mc-[\w-]+)\s*:/g)].map((achado) => achado[1] as string),
  );
  return arquivos
    .filter((arquivo) => AREA.test(arquivo))
    .flatMap((arquivo) => {
      const css = arquivo.endsWith(".css");
      const jsx = /\.[cm]?[jt]sx$/.test(arquivo);
      if (!css && !jsx) return [];
      if (arquivo === caminhoTokens) {
        return [...fonteTokens.matchAll(/var\(\s*(--mc-[\w-]+)/g)]
          .filter((referencia) => !nomes.has(referencia[1] as string))
          .map(() => ({ regra: "tokens-visuais", arquivo, alvo: "token inexistente" }));
      }
      const conteudo = ler(raiz, arquivo);
      const limpo = css ? conteudo.replace(/\/\*[\s\S]*?\*\//g, "") : conteudo;
      const primitivo = css && /(?:var\(\s*--mc-(?:cor|n)-|--mc-(?:cor|n)-[\w-]+\s*:)/i.test(limpo);
      const alvos = css
        ? [
            ...(arquivo.endsWith("/tokens.css") ? ["tokens.css fora de packages/ui"] : []),
            ...(primitivo ? ["primitivo"] : []),
            ...declaracoes(conteudo)
              .filter(
                ([propriedade, valor, forcas]) =>
                  propriedade.startsWith("--mc-") || !permitido(propriedade, valor, nomes, forcas),
              )
              .map(([propriedade, valor]) => `${propriedade}: ${valor.replace(/\s+/g, " ")}`),
          ]
        : estilosJsx(arquivo, conteudo, nomes);
      return alvos.map((alvo) => ({ regra: "tokens-visuais", arquivo, alvo }));
    });
}
