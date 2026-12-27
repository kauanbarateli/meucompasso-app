import { API } from "typescript/sync";

let aberta: API | undefined;

/** O compilador roda em processo à parte; uma conexão basta e ela não segura o Node. */
function compilador(): API {
  aberta ??= new API({ cwd: process.cwd() });
  return aberta;
}

export function arvoreDe(caminho: string, codigo: string) {
  const fonte = compilador().createSourceFile(caminho, codigo);
  fonte.dispose();
  return fonte.sourceFile;
}

/** As opções como o TypeScript as vê, já com tudo o que veio por `extends`. */
export function opcoesDoTsconfig(caminho: string): Record<string, unknown> {
  return compilador().parseConfigFile(caminho).options as Record<string, unknown>;
}
