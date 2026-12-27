/** A configuração é fornecida por um módulo do operador, fora do serviço da aplicação. */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { executarUmaRodada } from "./executor.ts";
import { copiarParaAcervo } from "./rodada.ts";

type Operacao = Parameters<typeof copiarParaAcervo>[0];
type Captura = Parameters<typeof copiarParaAcervo>[1];
export interface ConfiguracaoDaRodada {
  operacao: Operacao;
  captura: Captura;
}

/** Segura a trava externa desde a reabertura até a confirmação no acervo. */
export async function executarCopia(configuracao: ConfiguracaoDaRodada) {
  return executarUmaRodada(
    () => configuracao.captura.origem.conectar(),
    async () => {
      await copiarParaAcervo(configuracao.operacao, configuracao.captura);
    },
  );
}

async function principal() {
  const caminho = process.argv[2];
  if (!caminho || process.argv.length !== 3) {
    throw new Error("Informe o caminho do módulo de configuração da cópia.");
  }
  const modulo = (await import(pathToFileURL(resolve(caminho)).href)) as {
    configurar?: () => Promise<ConfiguracaoDaRodada> | ConfiguracaoDaRodada;
  };
  if (typeof modulo.configurar !== "function") throw new Error("Configuração da cópia inválida.");
  const resultado = await executarCopia(await modulo.configurar());
  console.log(resultado);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  principal().catch(() => {
    console.error("A rodada da cópia não foi concluída.");
    process.exitCode = 1;
  });
}
