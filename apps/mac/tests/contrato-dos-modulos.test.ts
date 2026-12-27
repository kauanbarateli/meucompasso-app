import { existsSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { CONSULTAS_DE_FORA } from "@app/cliente/dados";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import {
  isCallExpression,
  isImportDeclaration,
  isObjectLiteralExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isShorthandPropertyAssignment,
  isStringLiteralLikeNode,
  type Node,
  SyntaxKind,
} from "typescript/ast";
import { API, ModuleKind, ScriptTarget } from "typescript/sync";
import { expect, it } from "vitest";
import { arvoreDe } from "../../../config/fronteiras/lib/typescript.ts";
import {
  CAPACIDADES_DOS_AGENTES,
  CAPACIDADES_DOS_APLICATIVOS,
} from "../../web/servidor/aplicativos.ts";
import { MODULOS } from "../../web/servidor/montagem.ts";

const raiz = fileURLToPath(new URL("../../../", import.meta.url));
const pacote = join(raiz, "apps/mac/pacote");
const pastasDosModulos = join(raiz, "modules");
const contrato = readFileSync(
  join(raiz, "apps/mac/Packages/DadosLocais/Sources/RespostaDoContrato.swift"),
  "utf8",
);
const exemplos = JSON.parse(
  readFileSync(join(raiz, "contracts/ponte-mac/v1/respostas-do-servico.json"), "utf8"),
) as {
  consulta?: string;
  privada?: string;
  comandos?: string[];
  servico: { receipt?: { code?: string | null; result?: string } };
  pagina: { dados?: unknown; recibo?: { code?: string | null; result?: string } };
}[];

/** Parte do registro do pacote e segue os adaptadores locais, como o do Drive. */
function modulosMontados(arquivo: string, lidos = new Set<string>()): string[] {
  if (lidos.has(arquivo)) return [];
  lidos.add(arquivo);
  const fonte = arvoreDe(arquivo, readFileSync(arquivo, "utf8"));
  return fonte.statements.flatMap((no) => {
    if (!isImportDeclaration(no) || !isStringLiteralLikeNode(no.moduleSpecifier)) return [];
    if (no.importClause?.phaseModifier === SyntaxKind.TypeKeyword) return [];
    const caminho = no.moduleSpecifier.text;
    const nome = /^@app\/([^/]+)\/interface$/.exec(caminho)?.[1];
    if (nome && existsSync(join(pastasDosModulos, nome))) return [nome];
    if (!caminho.startsWith(".")) return [];
    const local = resolve(arquivo, "..", caminho);
    return local.startsWith(pacote + sep) && /\.tsx?$/.test(local) && existsSync(local)
      ? modulosMontados(local, lidos)
      : [];
  });
}

/** Só do agente de fora (ADR 0125): pede uma capacidade que o app não recebe, de propósito. */
const SO_DO_AGENTE: ReadonlySet<string> = new Set(["clickup.tarefasClickUpDoAgente"]);

function chavesDoSwift(nome: "consultas" | "privadas" | "frasesDoRecibo"): Set<string> {
  const tabela = new RegExp(`static let ${nome}(?:: [^=\\n]+)? = \\[\\n([\\s\\S]*?)^    \\]`, "m");
  const corpo = tabela.exec(contrato)?.[1];
  if (!corpo) throw new Error(`RespostaDoContrato.swift: lista ${nome} não encontrada.`);
  return new Set(
    Array.from(corpo.matchAll(/^ {8}"[A-Za-z0-9_]+":/gm), ([linha]) => linha.slice(9, -2)),
  );
}

/** Resolve literais, constantes e uniões de códigos nos objetos de impedimento dos módulos. */
function codigosDosModulos(nomes: string[], faltas: string[]) {
  const portas = nomes.map((nome) => join(pastasDosModulos, nome, "servidor.ts"));
  using api = new API({ cwd: raiz });
  using programa = api.createProgram(portas, {
    target: ScriptTarget.ESNext,
    module: ModuleKind.NodeNext,
    noEmit: true,
    skipLibCheck: true,
  });
  const tipos = programa.getProject().checker;
  const porModulo = new Map(nomes.map((nome) => [nome, new Set<string>()]));
  for (const arquivo of programa.getSourceFileNames()) {
    const nome = nomes.find((id) => arquivo.startsWith(join(pastasDosModulos, id) + sep));
    if (!nome) continue;
    const codigos = porModulo.get(nome);
    const fonte = programa.getSourceFile(arquivo);
    if (!codigos || !fonte) continue;
    const visitar = (no: Node) => {
      if (
        (isPropertyAssignment(no) || isShorthandPropertyAssignment(no)) &&
        no.name.getText(fonte) === "code" &&
        isObjectLiteralExpression(no.parent) &&
        no.parent.properties.some(
          (campo) => "name" in campo && campo.name?.getText(fonte) === "message",
        ) &&
        !(
          isCallExpression(no.parent.parent) &&
          isPropertyAccessExpression(no.parent.parent.expression) &&
          no.parent.parent.expression.name.text === "addIssue"
        )
      ) {
        const expressao = isPropertyAssignment(no) ? no.initializer : no.name;
        const tipo = tipos.getTypeAtLocation(expressao);
        const opcoes = tipo.isUnionType() ? tipo.getTypes() : [tipo];
        for (const opcao of opcoes) {
          if (opcao.isStringLiteralType()) codigos.add(opcao.value);
          else {
            const { line } = fonte.getLineAndCharacterOfPosition(expressao.getStart(fonte));
            faltas.push(
              `${nome}: código de recibo não enumerável em ${fonte.fileName.slice(raiz.length)}:${line + 1}`,
            );
          }
        }
      }
      no.forEachChild(visitar);
    };
    visitar(fonte);
  }
  return porModulo;
}

// Só entram no módulo com o provedor montado: o registro de prova não as traz.
it("toda consulta de fora tem formato e exemplo no Mac", () => {
  const consultas = chavesDoSwift("consultas");
  for (const nome of CONSULTAS_DE_FORA) {
    expect(consultas.has(nome), nome).toBe(true);
    expect(
      exemplos.some((caso) => caso.consulta === nome && Object.hasOwn(caso.pagina, "dados")),
      nome,
    ).toBe(true);
  }
});

it("toda operação dos módulos montados no Mac tem formato, recibo, capacidade e exemplo", () => {
  const faltas: string[] = [];
  const consultas = chavesDoSwift("consultas");
  const privadas = chavesDoSwift("privadas");
  const frases = chavesDoSwift("frasesDoRecibo");
  const capacidades = new Set(CAPACIDADES_DOS_APLICATIVOS.map(({ nome }) => nome));
  const dosAgentes = new Set(CAPACIDADES_DOS_AGENTES.map(({ nome }) => nome));
  const montados = [...new Set(modulosMontados(join(pacote, "principal.tsx")))];
  expect(montados).toContain("cofre");
  const codigos = codigosDosModulos(montados, faltas);
  const comuns = [
    "invalido",
    "nao_encontrado",
    "versao_antiga",
    "operacao_anterior_sem_efeito",
    "ainda_pode_concluir",
  ];

  for (const nome of montados) {
    const modulo: ModuloNoServidor | undefined = MODULOS.find(({ id }) => id === nome);
    if (!modulo) {
      faltas.push(`${nome}: módulo do pacote ausente na montagem do serviço`);
      continue;
    }
    for (const [operacao, acesso] of Object.entries({
      ...modulo.consultas,
      ...modulo.comandos,
      ...modulo.privadas,
    })) {
      if (SO_DO_AGENTE.has(`${nome}.${operacao}`) && dosAgentes.has(acesso.capacidade ?? ""))
        continue;
      if (!acesso.soNoAplicativo && (!acesso.capacidade || !capacidades.has(acesso.capacidade)))
        faltas.push(`${nome}.${operacao}: falta capacidade delegável em aplicativos.ts`);
    }
    for (const consulta of Object.keys(modulo.consultas)) {
      if (!consultas.has(consulta))
        faltas.push(`${nome}.${consulta}: falta formato em RespostaDoContrato.swift`);
      if (
        !exemplos.some((caso) => caso.consulta === consulta && Object.hasOwn(caso.pagina, "dados"))
      )
        faltas.push(`${nome}.${consulta}: falta exemplo de dados em respostas-do-servico.json`);
    }
    for (const privada of Object.keys(modulo.privadas ?? {})) {
      if (!privadas.has(privada))
        faltas.push(`${nome}.${privada}: falta formato privado em RespostaDoContrato.swift`);
      if (!exemplos.some((caso) => caso.privada === privada && Object.hasOwn(caso.pagina, "dados")))
        faltas.push(`${nome}.${privada}: falta exemplo privado em respostas-do-servico.json`);
    }
    for (const comando of Object.keys(modulo.comandos)) {
      if (
        !exemplos.some(
          (caso) =>
            caso.comandos?.includes(comando) &&
            caso.servico.receipt?.result === "applied" &&
            caso.pagina.recibo?.result === "applied",
        )
      )
        faltas.push(
          `${nome}.${comando}: falta exemplo de recibo aplicado em respostas-do-servico.json`,
        );
    }
    const exigidos = Object.keys(modulo.comandos).length
      ? [...comuns, ...(codigos.get(nome) ?? [])]
      : [];
    for (const codigo of new Set(exigidos)) {
      if (!frases.has(codigo))
        faltas.push(`${nome}: falta código de recibo ${codigo} em frasesDoRecibo`);
      if (
        !exemplos.some(
          (caso) => caso.servico.receipt?.code === codigo && caso.pagina.recibo?.code === codigo,
        )
      )
        faltas.push(
          `${nome}: falta exemplo do código de recibo ${codigo} em respostas-do-servico.json`,
        );
    }
  }
  expect(faltas).toEqual([]);
});
