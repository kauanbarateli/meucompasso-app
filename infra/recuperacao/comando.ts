/** A configuração é fornecida por um módulo do operador, fora do serviço da aplicação. */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { executarUmaRodada } from "./executor.ts";
import { abrirCopia } from "./publicacao.ts";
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

/** Liga a proteção só quando a ponta do acervo abre e coincide com a confirmação na origem. */
export async function ativarProtecaoDaCopia(configuracao: ConfiguracaoDaRodada) {
  const pasta = await mkdtemp(join(tmpdir(), "verificar-copia-"));
  try {
    const aberta = await abrirCopia({ ...configuracao.operacao, pasta });
    const conexao = await configuracao.captura.origem.conectar();
    try {
      const resultado = await conexao.query(
        `UPDATE recovery.copy_control SET configured = true, protection_enabled = true
         WHERE only_row AND EXISTS (SELECT 1 FROM recovery.state WHERE last_point = $1)`,
        [aberta.ponto.marker],
      );
      if (resultado.rowCount !== 1) throw new Error("A origem não confirma o ponto do acervo.");
    } finally {
      await conexao.end();
    }
  } finally {
    await rm(pasta, { recursive: true, force: true });
  }
}

async function principal() {
  const ativar = process.argv[2] === "--ativar";
  const caminho = process.argv[ativar ? 3 : 2];
  if (!caminho || process.argv.length !== (ativar ? 4 : 3)) {
    throw new Error("Informe o caminho do módulo de configuração da cópia.");
  }
  const modulo = (await import(pathToFileURL(resolve(caminho)).href)) as {
    configurar?: () => Promise<ConfiguracaoDaRodada> | ConfiguracaoDaRodada;
  };
  if (typeof modulo.configurar !== "function") throw new Error("Configuração da cópia inválida.");
  const configuracao = await modulo.configurar();
  if (ativar) {
    await ativarProtecaoDaCopia(configuracao);
    console.log("protecao_ativada");
  } else {
    console.log(await executarCopia(configuracao));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  principal().catch(() => {
    console.error("A rodada da cópia não foi concluída.");
    process.exitCode = 1;
  });
}
