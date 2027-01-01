import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isFunctionDeclaration, SyntaxKind } from "typescript/ast";
import { arvoreDe } from "./typescript.ts";

const REGISTRO = "contracts/sync/v1/consultas-locais.json";
const REGRA = "consulta-sem-leitura-local";

function temConsulta(raiz: string, porta: string, consulta: string) {
  const caminho = join(raiz, porta);
  if (!existsSync(caminho)) return false;
  const fonte = arvoreDe(porta, readFileSync(caminho, "utf8"));
  return fonte.statements.some(
    (parte) =>
      isFunctionDeclaration(parte) &&
      parte.name?.text === consulta &&
      parte.body &&
      [...(parte.modifiers ?? [])].some(
        (modificador) => modificador.kind === SyntaxKind.ExportKeyword,
      ) &&
      ![...(parte.modifiers ?? [])].some(
        (modificador) => modificador.kind === SyntaxKind.DefaultKeyword,
      ),
  );
}

export function conferirConsultasLocais(raiz: string) {
  const caminho = join(raiz, REGISTRO);
  if (!existsSync(caminho)) return [];
  const registro: unknown = JSON.parse(readFileSync(caminho, "utf8"));
  const recusar = (alvo: string) => ({ regra: REGRA, arquivo: REGISTRO, alvo });
  if (registro === null || typeof registro !== "object" || Array.isArray(registro)) {
    return [recusar("esperado um mapa de consulta para módulo")];
  }
  return Object.entries(registro).flatMap(([consulta, modulo]) => {
    if (
      !/^[A-Za-z]{1,64}$/.test(consulta) ||
      typeof modulo !== "string" ||
      !/^[a-z][a-z0-9-]*$/.test(modulo)
    ) {
      return [recusar(consulta)];
    }
    const porta = `modules/${modulo}/local.ts`;
    return temConsulta(raiz, porta, consulta) ? [] : [recusar(`${porta}: ${consulta}`)];
  });
}
