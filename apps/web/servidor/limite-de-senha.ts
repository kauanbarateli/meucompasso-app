import type { Desafio } from "@app/conectores/desafio";
import type { Banco } from "@app/servidor/banco";
import {
  concluirTentativaDeSenha,
  contarEntradaSemRede,
  obterChaveDeRede,
  reservarTentativaDeSenha,
  type SujeitoDaSenha,
} from "@app/servidor/limites-de-abuso";
import { conferirDesafio } from "./desafio.ts";
import { origemDeRede, resumoDaOrigemDesconhecida } from "./origem-de-rede.ts";

type Decisao =
  | { situacao: "permitido"; concluir: (correta: boolean) => Promise<void> }
  | { situacao: "espera" }
  | { situacao: "desafio"; desafio: Desafio };

/** A conta anônima é separada por rede; uma credencial já conferida tem janela própria. */
export async function limitarSenha(
  conexoes: Banco["conexoes"],
  pedido: Request | null,
  sujeito: SujeitoDaSenha,
  prova?: unknown,
  desafioJaResolvido = false,
): Promise<Decisao> {
  if (process.env.ABUSO_LIMITES_ATIVOS !== "sim")
    return { situacao: "permitido", concluir: async () => {} };
  const segredo = process.env.RECIBO_CHAVE;
  if (!segredo) throw new Error("Limite de senha indisponível.");
  const limite = Number(process.env.LIMITE_SENHA_TENTATIVAS ?? "10");
  const agregado = Number(process.env.LIMITE_SENHA_AGREGADO ?? "10");
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const redeDoDia = "email" in sujeito ? await obterChaveDeRede(conexoes) : null;
    const rede = redeDoDia
      ? origemDeRede(
          pedido?.headers ?? new Headers(),
          process.env.CABECALHO_DE_REDE,
          redeDoDia.chave,
          redeDoDia.dia,
        )
      : null;
    let resolveu = desafioJaResolvido;
    if (redeDoDia && !rede) {
      const geral = await contarEntradaSemRede(
        conexoes,
        redeDoDia.dia,
        Number(process.env.LIMITE_SENHA_GERAL_HORA ?? "1000"),
      );
      if (geral === "dia_mudou") continue;
      if (geral === "desafio" && !resolveu) {
        const contexto = resumoDaOrigemDesconhecida(redeDoDia.chave, redeDoDia.dia);
        const desafio = await conferirDesafio(conexoes, "entrada", contexto, prova);
        if (!desafio.aceito) return { situacao: "desafio", desafio: desafio.desafio };
        resolveu = true;
      }
    }
    const opcoes = { limite, agregado, resolveu, ...(redeDoDia && { dia: redeDoDia.dia }) };
    let reserva = await reservarTentativaDeSenha(conexoes, segredo, sujeito, rede, opcoes);
    if (reserva.situacao === "dia_mudou") continue;
    if (reserva.situacao === "espera") return { situacao: "espera" };
    if (reserva.situacao === "desafio") {
      const redeDoDesafio =
        rede ?? (redeDoDia ? resumoDaOrigemDesconhecida(redeDoDia.chave, redeDoDia.dia) : null);
      const desafio = await conferirDesafio(conexoes, "entrada", redeDoDesafio, prova);
      if (!desafio.aceito) return { situacao: "desafio", desafio: desafio.desafio };
      reserva = await reservarTentativaDeSenha(conexoes, segredo, sujeito, rede, {
        ...opcoes,
        resolveu: true,
      });
      if (reserva.situacao === "dia_mudou") continue;
      if (reserva.situacao !== "permitido") {
        if (reserva.situacao === "espera") return { situacao: "espera" };
        throw new Error("Contagem de senha indisponível.");
      }
    }
    if (!("id" in reserva)) throw new Error("Contagem de senha indisponível.");
    const id = reserva.id;
    return {
      situacao: "permitido",
      concluir: (correta) => concluirTentativaDeSenha(conexoes, id, correta, limite),
    };
  }
  throw new Error("Contagem de senha indisponível.");
}

/** Código curto tem janela por conta, independente de qual sessão ou reenvio o apresentou. */
export async function limitarCodigoDaConta(
  conexoes: Banco["conexoes"],
  conta: string,
): Promise<{ concluir: (correto: boolean) => Promise<void> } | null> {
  if (process.env.ABUSO_LIMITES_ATIVOS !== "sim") return { concluir: async () => {} };
  const segredo = process.env.RECIBO_CHAVE;
  if (!segredo) throw new Error("Limite de código indisponível.");
  const limite = Number(process.env.LIMITE_CODIGO_CONFIRMACAO ?? "5");
  const reserva = await reservarTentativaDeSenha(
    conexoes,
    segredo,
    { credencial: `codigo-confirmacao:${conta}` },
    null,
    { limite, agregado: limite, resolveu: false },
  );
  if (!("id" in reserva)) return null;
  return { concluir: (correto) => concluirTentativaDeSenha(conexoes, reserva.id, correto, limite) };
}

/** Trocas concluídas são contadas pela conta: a sessão muda depois de cada uma. */
export async function limitarTrocasDaConta(
  conexoes: Banco["conexoes"],
  conta: string,
): Promise<{ concluir: (trocou: boolean) => Promise<void> } | null> {
  if (process.env.ABUSO_LIMITES_ATIVOS !== "sim") return { concluir: async () => {} };
  const segredo = process.env.RECIBO_CHAVE;
  if (!segredo) throw new Error("Limite de trocas indisponível.");
  const limite = Number(process.env.LIMITE_TROCAS_SENHA ?? "3");
  const reserva = await reservarTentativaDeSenha(
    conexoes,
    segredo,
    { credencial: `troca-senha:${conta}` },
    null,
    { limite, agregado: limite, resolveu: false },
  );
  if (!("id" in reserva)) return null;
  // Nesta janela, o evento a contar é uma troca concluída, e não uma senha incorreta.
  return { concluir: (trocou) => concluirTentativaDeSenha(conexoes, reserva.id, !trocou, limite) };
}
