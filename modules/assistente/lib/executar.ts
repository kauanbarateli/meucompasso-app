import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import type { Relogio } from "@app/base/relogio";
import type { Fuso } from "@app/base/tempo";
import type { ProvedorDeIa, TrechoDaIa } from "@app/conectores/ia";
import type { Banco } from "@app/servidor/banco";
import type { Contexto } from "@app/servidor/modulo";
import { z } from "zod";
import { centavosDoCusto, chaveDaFonte, conferirFontes, type Fonte } from "../dominio.ts";
import {
  corresponde,
  type FonteDisponivel,
  fonteEstaAutorizada,
  fontesDisponiveis,
  permissoesDaIa,
} from "./fontes.ts";
import type { ConfiguracaoDaIa, PoliticaDaIa } from "./politica.ts";
import {
  ajustarUso,
  cancelarReserva,
  comprometido,
  mesDaIa,
  reservarUso,
  travarOrcamento,
} from "./uso.ts";

export interface AmbienteDaIa extends PoliticaDaIa {
  banco: Banco;
  relogio: Relogio;
  ids: GeradorDeIds;
  registrar?: (registro: {
    tipo: string;
    codigo: string;
    duracaoMs: number;
    contagem: number;
  }) => void;
}

export interface PedidoDaIa<T> {
  titular: Id;
  fuso: Fuso;
  fontes: readonly { fonte: Fonte; registros: readonly Id[] }[];
  interpretar(texto: string): T | null;
  /** Só grava no banco, na transação que conferiu novamente as permissões. */
  gravar(contexto: Contexto, resposta: T): Promise<void>;
}

type Codigo =
  | "gravado"
  | "indisponivel"
  | "sem_teto"
  | "sem_fontes"
  | "descartado"
  | "teto_atingido"
  | "resposta_invalida"
  | "provedor_indisponivel";
export interface ResultadoDaIa {
  codigo: Codigo;
  fontes: readonly Fonte[];
}

type TrechoConferido = TrechoDaIa & {
  fonte: Fonte;
  versao: number;
  geracao: number | null;
};

async function autorizadas(politica: PoliticaDaIa, contexto: Contexto, travar: boolean) {
  // Ordem compartilhada com os comandos de autorização: primeiro conexões, depois permissões.
  const fontes = await fontesDisponiveis(politica, contexto, travar);
  const permissoes = await permissoesDaIa(contexto, travar);
  const porChave = new Map<string, FonteDisponivel & { versao: number }>();
  for (const fonte of fontes) {
    const linha = permissoes.find((permissao) => corresponde(permissao, fonte));
    if (fonte.ler && fonteEstaAutorizada(linha, fonte, politica.configuracao?.politica)) {
      porChave.set(chaveDaFonte(fonte.fonte), { ...fonte, versao: linha.version });
    }
  }
  return porChave;
}

function visao(
  ambiente: AmbienteDaIa,
  titular: Id,
  fuso: Fuso,
  banco: Contexto["banco"],
): Contexto {
  return { banco, titular, fuso, agora: ambiente.relogio.agora() };
}

async function montarTrechos<T>(ambiente: AmbienteDaIa, pedido: PedidoDaIa<T>) {
  return ambiente.banco.lerComoPessoa(pedido.titular, async (banco) => {
    const contexto = visao(ambiente, pedido.titular, pedido.fuso, banco);
    const disponiveis = await autorizadas(ambiente, contexto, false);
    const entradas = new Map(pedido.fontes.map((item) => [chaveDaFonte(item.fonte), item]));
    const selecionadas = conferirFontes(
      pedido.fontes.map(({ fonte }) => fonte),
      new Map([...disponiveis].map(([chave, { versao }]) => [chave, versao])),
    );
    const trechos: TrechoConferido[] = [];
    for (const { fonte, versao } of selecionadas) {
      const chave = chaveDaFonte(fonte);
      const disponivel = disponiveis.get(chave);
      const entrada = entradas.get(chave);
      if (!disponivel?.ler || !entrada) continue;
      const texto = await disponivel.ler(contexto, entrada.registros);
      if (texto)
        trechos.push({ texto, fonte: disponivel.fonte, versao, geracao: disponivel.geracao });
    }
    return trechos;
  });
}

async function continuamAutorizadas(
  ambiente: AmbienteDaIa,
  contexto: Contexto,
  trechos: readonly TrechoConferido[],
) {
  const atuais = await autorizadas(ambiente, contexto, true);
  return trechos.every(({ fonte, versao, geracao }) => {
    const atual = atuais.get(chaveDaFonte(fonte));
    return atual?.versao === versao && atual.geracao === geracao;
  });
}

const quantidade = z.number().int().nonnegative();
const respostaDaIa = z.strictObject({
  texto: z.string().min(1),
  tokensEntrada: quantidade,
  tokensSaida: quantidade,
  custoEmMilionesimos: quantidade,
});

async function chamar(
  provedor: ProvedorDeIa,
  trechos: readonly TrechoDaIa[],
  prazoMs: number,
): Promise<{ resposta: unknown } | { falha: true }> {
  const sinal = AbortSignal.timeout(prazoMs);
  try {
    return await new Promise((resolver, rejeitar) => {
      const parar = () => rejeitar(sinal.reason);
      sinal.addEventListener("abort", parar, { once: true });
      void provedor
        .chamar(trechos, sinal)
        .then((resposta) => resolver({ resposta }), rejeitar)
        .finally(() => sinal.removeEventListener("abort", parar));
    });
  } catch {
    return { falha: true };
  }
}

async function processar<T>(
  ambiente: AmbienteDaIa,
  configuracao: ConfiguracaoDaIa,
  pedido: PedidoDaIa<T>,
  teto: number,
): Promise<ResultadoDaIa> {
  const { banco, ids } = ambiente;
  const naConta = <V>(fazer: (contexto: Contexto) => Promise<V>) =>
    banco.comoPessoa(pedido.titular, (transacao) =>
      fazer(visao(ambiente, pedido.titular, pedido.fuso, transacao)),
    );
  const trechos = await montarTrechos(ambiente, pedido);
  if (!trechos.length) return { codigo: "sem_fontes", fontes: [] };

  const carga = trechos.map(({ texto }) => ({ texto }));
  const fontes = trechos.map(({ fonte }) => fonte);
  const reserva = centavosDoCusto(configuracao.provedor.reservar(carga));
  const id = ids.novo();
  const mes = await naConta(async (contexto) =>
    (await reservarUso(contexto, id, fontes, teto, reserva)) ? mesDaIa(contexto) : null,
  );
  if (!mes) return { codigo: "teto_atingido", fontes: [] };

  const chamada = await naConta(async (contexto) => {
    await travarOrcamento(contexto);
    const saldoExcedido = (await comprometido(contexto, mes)) > teto;
    if (
      saldoExcedido ||
      !(await continuamAutorizadas(ambiente, contexto, trechos)) ||
      mes !== ambiente.relogio.agora().slice(0, 7)
    ) {
      await cancelarReserva(contexto, id);
      return { codigo: saldoExcedido ? "teto_atingido" : "descartado" } as const;
    }
    // Inicia sob as travas, depois de reservar e confirmar a reserva em outra transação.
    // O objeto impede que a transação espere pela resposta do provedor.
    return { resposta: chamar(configuracao.provedor, carga, configuracao.prazoMs ?? 10_000) };
  });
  if ("codigo" in chamada) return { codigo: chamada.codigo, fontes: [] };

  const veio = await chamada.resposta;
  if ("falha" in veio) return { codigo: "provedor_indisponivel", fontes };

  const resposta = respostaDaIa.safeParse(veio.resposta);
  if (!resposta.success) return { codigo: "resposta_invalida", fontes };
  const { tokensEntrada, tokensSaida, custoEmMilionesimos, texto } = resposta.data;
  const tokens = tokensEntrada + tokensSaida;
  if (!Number.isSafeInteger(tokens)) return { codigo: "resposta_invalida", fontes };
  const custo = centavosDoCusto(custoEmMilionesimos);

  // O acerto registrado pelo fornecedor permanece mesmo se o destino não conseguir gravar.
  await naConta(async (contexto) => {
    await travarOrcamento(contexto);
    await ajustarUso(contexto, id, custo, tokens);
  });
  if (custo > reserva) return { codigo: "provedor_indisponivel", fontes };
  try {
    const interpretada = pedido.interpretar(texto);
    if (interpretada === null) return { codigo: "resposta_invalida", fontes };
    return await naConta(async (contexto) => {
      if (!(await continuamAutorizadas(ambiente, contexto, trechos))) {
        return { codigo: "descartado", fontes };
      }
      await pedido.gravar(contexto, interpretada);
      return { codigo: "gravado", fontes };
    });
  } catch {
    return { codigo: "indisponivel", fontes };
  }
}

export async function executarIa<T>(
  ambiente: AmbienteDaIa,
  pedido: PedidoDaIa<T>,
): Promise<ResultadoDaIa> {
  const inicio = ambiente.relogio.agora();
  const configuracao = ambiente.configuracao;
  let resultado: ResultadoDaIa = { codigo: "indisponivel", fontes: [] };
  try {
    if (configuracao) {
      const teto = configuracao.tetoEmCentavos;
      resultado =
        teto === null
          ? { codigo: "sem_teto", fontes: [] }
          : await processar(ambiente, configuracao, pedido, teto);
    }
  } catch {
    // Adaptadores, validadores e destinos podem carregar conteúdo nas suas exceções.
  }
  ambiente.registrar?.({
    tipo: "chamada_ia",
    codigo: resultado.codigo,
    duracaoMs: Math.max(0, Date.parse(ambiente.relogio.agora()) - Date.parse(inicio)),
    contagem: resultado.fontes.length,
  });
  return resultado;
}
