/** A entrada de uma credencial e a gravação no cofre têm caminhos explícitos. */
import { readdirSync, readFileSync } from "node:fs";
import {
  isCallExpression,
  isFunctionDeclaration,
  isIdentifier,
  isMethodDeclaration,
  isPropertyAccessExpression,
  type Node,
} from "typescript/ast";
import { API } from "typescript/sync";
import { expect, it } from "vitest";

const pasta = new URL("../lib/", import.meta.url);
function caminho(no: Node): string {
  if (isIdentifier(no)) return no.text;
  if (isPropertyAccessExpression(no)) return `${caminho(no.expression)}.${no.name.text}`;
  return "";
}

const compilador = new API({ cwd: process.cwd() });
const fontes = readdirSync(pasta)
  .filter((nome) => nome.endsWith(".ts"))
  .map((nome) => {
    using fonte = compilador.createSourceFile(nome, readFileSync(new URL(nome, pasta), "utf8"));
    return { nome, raiz: fonte.sourceFile };
  });

function chamadas(reconhecer: (expressao: string) => boolean) {
  const encontradas: string[] = [];
  for (const { nome, raiz } of fontes) {
    function visitar(no: Node, funcao = "") {
      if ((isFunctionDeclaration(no) || isMethodDeclaration(no)) && no.name)
        funcao = caminho(no.name);
      if (isCallExpression(no) && reconhecer(caminho(no.expression))) {
        encontradas.push(`${nome}:${funcao}`);
      }
      no.forEachChild((filho) => visitar(filho, funcao));
    }
    visitar(raiz);
  }
  return encontradas.sort();
}

it("as únicas trocas e renovações passam pelo destino normal ou pela compensação", () => {
  expect(chamadas((x) => /\.autorizador\.(trocar|renovar)$/.test(x))).toEqual([
    "autorizacao.ts:concluir",
    "ciclo.ts:preparar",
  ]);
  expect(new Set(chamadas((x) => x === "destinarCredencial"))).toEqual(
    new Set([
      "autorizacao.ts:concluir",
      // A chave que a pessoa colou entra em uso na conexão dela (ADR 0140).
      "chave.ts:conectarPorChave",
      "ciclo.ts:aplicarRenovacao",
      // A recusada antes da hora volta à mesma conexão, marcada para renovar.
      "ciclo.ts:renovarCredencialRecusada",
      "revogacoes.ts:compensarCredencial",
    ]),
  );
  expect(chamadas((x) => x === "compensarCredencial")).toEqual([
    "autorizacao.ts:concluir",
    "ciclo.ts:compensarPreparacao",
  ]);
});

it("só o destino grava credencial no cofre, além das aberturas que guardam o verificador", () => {
  expect(chamadas((x) => /\.segredos\.guardar$/.test(x))).toEqual([
    "autorizacao.ts:iniciar",
    "revogacoes.ts:destinarCredencial",
    "revogacoes.ts:guardarParaRevogar",
    // Não é credencial: o verificador do seletor do Drive e a geração da conexão na abertura.
    "seletor-drive.ts:abrirSeletorDrive",
  ]);
  expect(chamadas((x) => x === "guardarParaRevogar")).toEqual([
    "revogacoes.ts:destinarCredencial",
    "revogacoes.ts:destinarCredencial",
  ]);
});
