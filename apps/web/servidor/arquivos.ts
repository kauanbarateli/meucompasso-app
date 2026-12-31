/** Montagem separada para que as outras rotas não dependam do processador de imagem. */
import { criarApiDeArquivos } from "@app/servidor/arquivos";
import { montagem } from "./montagem.ts";

let api: ReturnType<typeof criarApiDeArquivos> | null = null;
export const apiDeArquivos = () => (api ??= criarApiDeArquivos(montagem().fontes));
