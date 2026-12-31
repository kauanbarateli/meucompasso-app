import { resolve } from "node:path";
import {
  isJsxAttribute,
  isJsxExpression,
  isJsxOpeningElement,
  isJsxSelfClosingElement,
  isStringLiteral,
  type Node,
  SyntaxKind,
} from "typescript/ast";
import { expect, it } from "vitest";
import { ler, listarArquivos } from "../lib/arquivos.ts";
import { arvoreDe } from "../lib/typescript.ts";

/** Cobre os campos compartilhados e controles crus que possam entrar no Cofre. */
function camposSemProtecao(arquivo: string, codigo: string): string[] {
  const fonte = arvoreDe(arquivo, codigo);
  const erros: string[] = [];
  function visitar(no: Node) {
    if (isJsxOpeningElement(no) || isJsxSelfClosingElement(no)) {
      const nome = no.tagName.getText(fonte);
      if (["Campo", "CampoSenha", "AreaDeTexto", "input", "textarea"].includes(nome)) {
        const atributos = no.attributes.properties.filter(isJsxAttribute);
        const obter = (chave: string) =>
          atributos.find((atributo) => atributo.name.getText(fonte) === chave)?.initializer;
        const ortografia = obter("spellCheck");
        if (
          !ortografia ||
          !isJsxExpression(ortografia) ||
          ortografia.expression?.kind !== SyntaxKind.FalseKeyword
        )
          erros.push(`${nome}:spellCheck`);
        for (const chave of ["autoComplete", "autoCorrect", "autoCapitalize"]) {
          const valor = obter(chave);
          if (!valor || !isStringLiteral(valor) || valor.text !== "off")
            erros.push(`${nome}:${chave}`);
        }
        const tipo = obter("type");
        const id = obter("id");
        const credencial =
          nome === "CampoSenha" ||
          (tipo && (!isStringLiteral(tipo) || tipo.text === "password")) ||
          (id && isStringLiteral(id) && id.text === "cofre-item-usuario");
        if (credencial) {
          for (const chave of ["data-1p-ignore", "data-lpignore", "data-bwignore"]) {
            const atributo = atributos.find((um) => um.name.getText(fonte) === chave);
            const valor = atributo?.initializer;
            const verdadeiro =
              atributo &&
              (!valor ||
                (isStringLiteral(valor) && valor.text === "true") ||
                (isJsxExpression(valor) && valor.expression?.kind === SyntaxKind.TrueKeyword));
            if (!verdadeiro) erros.push(`${nome}:${chave}`);
          }
        }
      }
    }
    no.forEachChild(visitar);
  }
  visitar(fonte);
  return erros;
}

it("recusa campos novos sem proteção da digitação", () => {
  const protegido = 'spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off"';
  expect(camposSemProtecao("exemplo.tsx", `<Campo ${protegido} />`)).toEqual([]);
  expect(camposSemProtecao("exemplo.tsx", `<AreaDeTexto ${protegido} />`)).toEqual([]);
  expect(camposSemProtecao("exemplo.tsx", '<Campo autoComplete="off" />')).toContain(
    "Campo:spellCheck",
  );
  expect(camposSemProtecao("exemplo.tsx", "<textarea spellCheck={true} />")).toContain(
    "textarea:spellCheck",
  );
  expect(camposSemProtecao("exemplo.tsx", `<Campo type="password" ${protegido} />`)).toContain(
    "Campo:data-1p-ignore",
  );
  expect(
    camposSemProtecao(
      "exemplo.tsx",
      `<Campo type="password" ${protegido} data-1p-ignore data-lpignore="true" data-bwignore />`,
    ),
  ).toEqual([]);
  expect(
    camposSemProtecao(
      "exemplo.tsx",
      `<Campo id="cofre-item-usuario" ${protegido} data-1p-ignore={false} data-lpignore="true" data-bwignore />`,
    ),
  ).toContain("Campo:data-1p-ignore");
});

it("protege todos os campos editáveis do Cofre", () => {
  const raiz = resolve(import.meta.dirname, "../../..");
  const erros = listarArquivos(raiz)
    .filter((arquivo) => /^modules\/cofre\/(?!tests\/).*\.tsx$/.test(arquivo))
    .flatMap((arquivo) =>
      camposSemProtecao(arquivo, ler(raiz, arquivo)).map((erro) => `${arquivo}: ${erro}`),
    );
  expect(erros).toEqual([]);
});
