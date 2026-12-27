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
      const { publicado } = await copiarParaAcervo(configuracao.operacao, configuracao.captura);
      if (publicado.faltas.length) avisarArquivosSemBytes(publicado.faltas.length);
    },
  );
}

class AtivacaoRecusada extends Error {
  readonly codigo: "PENDENCIA_54_MINUTOS" | "PONTO_NAO_CONFIRMADO";

  constructor(codigo: "PENDENCIA_54_MINUTOS" | "PONTO_NAO_CONFIRMADO", mensagem: string) {
    super(mensagem);
    this.codigo = codigo;
  }
}

function avisarArquivosSemBytes(contagem: number) {
  console.warn(JSON.stringify({ codigo: "ARQUIVOS_SEM_BYTES", contagem }));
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
         WHERE only_row AND EXISTS (SELECT 1 FROM recovery.state WHERE last_point = $1)
           AND NOT EXISTS (SELECT 1 FROM recovery.changes
             WHERE recorded_at <= clock_timestamp() - interval '54 minutes')`,
        [aberta.ponto.marker],
      );
      if (resultado.rowCount !== 1) {
        const { rows } = await conexao.query<{ atrasada: boolean }>(
          "SELECT EXISTS (SELECT 1 FROM recovery.changes WHERE recorded_at <= clock_timestamp() - interval '54 minutes') AS atrasada",
        );
        if (rows[0]?.atrasada)
          throw new AtivacaoRecusada("PENDENCIA_54_MINUTOS", "Há mudança pendente há 54 minutos.");
        throw new AtivacaoRecusada(
          "PONTO_NAO_CONFIRMADO",
          "A origem não confirma o ponto do acervo.",
        );
      }
      for (const aviso of aberta.avisos) {
        const faltas = /^ARQUIVOS_SEM_BYTES \((\d+)\)/.exec(aviso);
        if (faltas) avisarArquivosSemBytes(Number(faltas[1]));
      }
    } finally {
      await conexao.end();
    }
  } finally {
    await rm(pasta, { recursive: true, force: true });
  }
}

/** A operação pode abrir a trava sem desligar o diagnóstico do acervo configurado. */
export async function desativarProtecaoDaCopia(configuracao: ConfiguracaoDaRodada) {
  const conexao = await configuracao.captura.origem.conectar();
  try {
    const resultado = await conexao.query(
      "UPDATE recovery.copy_control SET protection_enabled = false WHERE only_row",
    );
    if (resultado.rowCount !== 1) throw new Error("Controle da cópia indisponível.");
  } finally {
    await conexao.end();
  }
}

async function principal() {
  const acao =
    process.argv[2] === "--ativar" || process.argv[2] === "--desativar" ? process.argv[2] : null;
  const caminho = process.argv[acao ? 3 : 2];
  if (!caminho || process.argv.length !== (acao ? 4 : 3)) {
    throw new Error("Informe o caminho do módulo de configuração da cópia.");
  }
  const modulo = (await import(pathToFileURL(resolve(caminho)).href)) as {
    configurar?: () => Promise<ConfiguracaoDaRodada> | ConfiguracaoDaRodada;
  };
  if (typeof modulo.configurar !== "function") throw new Error("Configuração da cópia inválida.");
  const configuracao = await modulo.configurar();
  if (acao === "--ativar") {
    await ativarProtecaoDaCopia(configuracao);
    console.log("protecao_ativada");
  } else if (acao === "--desativar") {
    await desativarProtecaoDaCopia(configuracao);
    console.log("protecao_desativada");
  } else {
    console.log(await executarCopia(configuracao));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  principal().catch((erro: unknown) => {
    if (erro instanceof AtivacaoRecusada) console.error(JSON.stringify({ codigo: erro.codigo }));
    else console.error("A rodada da cópia não foi concluída.");
    process.exitCode = 1;
  });
}
