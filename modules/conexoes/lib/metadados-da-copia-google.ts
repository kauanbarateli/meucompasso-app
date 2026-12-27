import type { Id } from "@app/base/identificadores";
import {
  baixarCopiaDoGoogle,
  exportarCopiaDoGoogle,
  FalhaDaCopiaGoogle,
  type FormatoDeCopia,
  type MetadadosParaCopia,
  metadadosParaCopia,
} from "@app/conectores/google/copia-drive";
import type { Contexto, Ler } from "@app/servidor/modulo";
import { comAcessoDoConector, geracaoDoConteudo } from "./conteudo.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { CONSULTAR_DRIVE, GOOGLE } from "./google-constantes.ts";
import { lerConexao } from "./linhas.ts";

/** O item escolhido no seletor, enquanto a conta, a permissão e a seleção valem. */
async function itemSelecionado(
  contexto: Pick<Contexto, "banco" | "titular">,
  conexaoId: Id,
  arquivoId: Id,
) {
  const conexao = await lerConexao(contexto, conexaoId);
  const geracao = await geracaoDoConteudo(contexto, {
    conexao: conexaoId,
    permissao: CONSULTAR_DRIVE,
  });
  if (!conexao || conexao.servico !== GOOGLE || geracao === null) return null;
  const arquivo = await contexto.banco
    .selectFrom("google_drive_items")
    .select("external_id")
    .where("owner_id", "=", contexto.titular)
    .where("connection_id", "=", conexaoId)
    .where("id", "=", arquivoId)
    .executeTakeFirst();
  if (!arquivo || typeof arquivo.external_id !== "string") return null;
  return { id: arquivo.external_id, identidade: conexao.identidade, geracao };
}

/** A geração vigente para este item, ou nulo. Não lê credencial nem chama o Google. */
export async function autorizacaoDaCopiaGoogle(
  contexto: Pick<Contexto, "banco" | "titular">,
  pedido: { conexao: Id; arquivo: Id },
) {
  return (await itemSelecionado(contexto, pedido.conexao, pedido.arquivo))?.geracao ?? null;
}

/** A seleção, a identidade e a credencial pertencem à mesma conexão do titular. */
export async function metadadosDaCopiaGoogle(
  fontes: FontesDoModulo,
  ler: Ler,
  pedido: {
    conexao: Id;
    arquivo: Id;
    sinal: AbortSignal;
    transportar: (pedido: Request) => Promise<Response>;
  },
): Promise<{ metadados: MetadadosParaCopia; geracao: number } | null> {
  const alvo = { conexao: pedido.conexao, permissao: CONSULTAR_DRIVE };
  const selecionado = await ler((contexto) =>
    itemSelecionado(contexto, pedido.conexao, pedido.arquivo),
  );
  if (!selecionado) return null;

  let metadados: MetadadosParaCopia | null = null;
  let falha: FalhaDaCopiaGoogle | null = null;
  const chamado = await comAcessoDoConector(
    fontes.segredos,
    ler,
    alvo,
    async (acesso, geracao) => {
      if (geracao !== selecionado.geracao) return;
      try {
        metadados = await metadadosParaCopia({
          acesso,
          id: selecionado.id,
          conta: pedido.conexao,
          identidadeGoogle: selecionado.identidade,
          sinal: pedido.sinal,
          transportar: pedido.transportar,
        });
      } catch (erro) {
        falha = erro instanceof FalhaDaCopiaGoogle ? erro : new FalhaDaCopiaGoogle("indisponivel");
      }
    },
    fontes.exigirConector,
  );
  // A leitura é curta e acontece depois de todas as chamadas externas, inclusive userinfo.
  const atual = await ler((contexto) => itemSelecionado(contexto, pedido.conexao, pedido.arquivo));
  const aindaPermitido =
    atual?.id === selecionado.id &&
    atual.identidade === selecionado.identidade &&
    atual.geracao === selecionado.geracao;
  if (!chamado || !aindaPermitido) return null;
  if (falha) throw falha;
  return metadados ? { metadados, geracao: selecionado.geracao } : null;
}

/**
 * Abre o conteúdo com a credencial daquela conexão e entrega o fluxo a `usar`. Falso: o acesso,
 * a seleção ou a geração mudaram. A falha do Google e a de `usar` sobem como vieram.
 */
export async function receberCopiaGoogle(
  fontes: FontesDoModulo,
  ler: Ler,
  pedido: {
    conexao: Id;
    arquivo: Id;
    geracao: number;
    metadados: MetadadosParaCopia;
    formato: FormatoDeCopia | "original";
    sinal: AbortSignal;
    transportar: (pedido: Request) => Promise<Response>;
  },
  usar: (conteudo: { bytes: ReadableStream<Uint8Array>; extensao: string | null }) => Promise<void>,
): Promise<boolean> {
  const alvo = { conexao: pedido.conexao, permissao: CONSULTAR_DRIVE };
  const selecionado = await ler((contexto) =>
    itemSelecionado(contexto, pedido.conexao, pedido.arquivo),
  );
  if (selecionado?.id !== pedido.metadados.id || selecionado.geracao !== pedido.geracao)
    return false;
  const fim: { usado: boolean; falha?: { erro: unknown } } = { usado: false };
  const chamado = await comAcessoDoConector(
    fontes.segredos,
    ler,
    alvo,
    async (acesso, geracao) => {
      if (geracao !== pedido.geracao) return;
      try {
        const chamada = {
          acesso,
          sinal: pedido.sinal,
          transportar: pedido.transportar,
          arquivo: pedido.metadados,
        };
        if (pedido.formato === "original") {
          const { bytes } = await baixarCopiaDoGoogle({ ...chamada, limite: 50_000_000 });
          await usar({ bytes, extensao: null });
        } else {
          const { bytes, extensao } = await exportarCopiaDoGoogle({
            ...chamada,
            formato: pedido.formato,
          });
          await usar({ bytes, extensao });
        }
        fim.usado = true;
      } catch (erro) {
        fim.falha = { erro };
      }
    },
    fontes.exigirConector,
  );
  if (fim.falha) throw fim.falha.erro;
  return chamado && fim.usado;
}
