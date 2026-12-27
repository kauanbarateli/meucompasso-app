import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import type { Relogio } from "@app/base/relogio";
import type { Fuso } from "@app/base/tempo";
import type { ProvedorDeIa, TrechoDaIa } from "@app/conectores/ia";
import { contaComAceite, Recusa } from "@app/servidor/api";
import type { Banco } from "@app/servidor/banco";
import { type Contexto, type LeitorDeConta, travarContadorDeMudancas } from "@app/servidor/modulo";
import { sql } from "kysely";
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
  marcarDespacho,
  mesDaIa,
  reservarUso,
  travarOrcamento,
} from "./uso.ts";

export interface AmbienteDaIa extends PoliticaDaIa {
  banco: Banco;
  relogio: Relogio;
  ids: GeradorDeIds;
  conta: LeitorDeConta;
  aceitesExigidos: Readonly<Record<string, number>>;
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
  | "fonte_repetida"
  | "aceite_pendente"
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
    await contaComAceite(ambiente, banco, pedido.titular);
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
const milionesimos = z.number().nonnegative().max(Number.MAX_SAFE_INTEGER).transform(Math.ceil);
const respostaDaIa = z.strictObject({
  texto: z.string().min(1).max(128_000),
  tokensEntrada: quantidade,
  tokensSaida: quantidade,
  custoEmMilionesimos: milionesimos,
});

const custoDoProvedor = z.object({ custoEmMilionesimos: milionesimos });
const tokensDoProvedor = z.object({ tokensEntrada: quantidade, tokensSaida: quantidade });
type RespostaDoProvedor = { resposta: unknown } | { falha: unknown };

async function chamar(
  provedor: ProvedorDeIa,
  trechos: readonly TrechoDaIa[],
  prazoMs: number,
): Promise<RespostaDoProvedor> {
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
  } catch (falha) {
    return { falha };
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
  const reserva = centavosDoCusto(milionesimos.parse(configuracao.provedor.reservar(carga)));
  const id = ids.novo();
  const despacho: { resposta?: Promise<RespostaDoProvedor> } = {};
  let confirmado = false;
  let cancelar = true;
  try {
    const mes = await naConta(async (contexto) =>
      (await reservarUso(contexto, id, fontes, teto, reserva)) ? mesDaIa(contexto) : null,
    );
    if (!mes) {
      cancelar = false;
      return { codigo: "teto_atingido", fontes: [] };
    }
    // Este marcador precisa estar confirmado antes de uma chamada que o banco não desfaz.
    if (!(await naConta((contexto) => marcarDespacho(contexto, id)))) {
      return { codigo: "descartado", fontes: [] };
    }

    const recusa = await naConta(async (contexto) => {
      await travarOrcamento(contexto);
      await contaComAceite(ambiente, contexto.banco, pedido.titular);
      if ((await comprometido(contexto, mes)) > teto) return "teto_atingido";
      if (
        !(await continuamAutorizadas(ambiente, contexto, trechos)) ||
        mes !== ambiente.relogio.agora().slice(0, 7)
      )
        return "descartado";

      // Inicia sob as travas. A transação termina sem esperar pela resposta do provedor.
      despacho.resposta = chamar(configuracao.provedor, carga, configuracao.prazoMs ?? 10_000);
      return null;
    });
    if (recusa) return { codigo: recusa, fontes: [] };
    confirmado = true;
  } catch (erro) {
    // A confirmação pode falhar depois de o transporte iniciar. O custo ainda deve ser acertado.
    if (!despacho.resposta) throw erro;
  } finally {
    if (cancelar && !despacho.resposta) {
      try {
        await naConta((contexto) => cancelarReserva(contexto, id));
      } catch {
        // A fila retoma as reservas antigas que ainda não chegaram ao despacho.
      }
    }
  }
  if (!despacho.resposta) return { codigo: "descartado", fontes: [] };

  const veio = await despacho.resposta;
  const dados = "falha" in veio ? veio.falha : veio.resposta;
  const medido = custoDoProvedor.safeParse(dados);
  if (medido.success) {
    const custo = centavosDoCusto(medido.data.custoEmMilionesimos);
    const quantidade = tokensDoProvedor.safeParse(dados);
    const total = quantidade.success
      ? quantidade.data.tokensEntrada + quantidade.data.tokensSaida
      : null;
    await naConta(async (contexto) => {
      await travarOrcamento(contexto);
      await ajustarUso(
        contexto,
        id,
        custo,
        total !== null && Number.isSafeInteger(total) ? total : null,
      );
    });
    if (custo > reserva) return { codigo: "provedor_indisponivel", fontes };
  }
  if (!confirmado || "falha" in veio) return { codigo: "provedor_indisponivel", fontes };
  const resposta = respostaDaIa.safeParse(dados);
  if (!resposta.success) return { codigo: "resposta_invalida", fontes };
  try {
    const interpretada = pedido.interpretar(resposta.data.texto);
    if (interpretada === null) return { codigo: "resposta_invalida", fontes };
    return await naConta(async (contexto) => {
      // A revogação já usa o contador antes das fontes. A gravação segue a mesma ordem.
      // Uma gravação que passar do prazo não segura uma revogação até o lock_timeout da API.
      await sql`SET LOCAL transaction_timeout = 0`.execute(contexto.banco);
      await sql`SET LOCAL transaction_timeout = '3s'`.execute(contexto.banco);
      await travarContadorDeMudancas(contexto);
      await contaComAceite(ambiente, contexto.banco, pedido.titular);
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
    if (
      new Set(pedido.fontes.map(({ fonte }) => chaveDaFonte(fonte))).size !== pedido.fontes.length
    ) {
      resultado = { codigo: "fonte_repetida", fontes: [] };
    } else if (configuracao) {
      const teto = configuracao.tetoEmCentavos;
      resultado =
        teto === null
          ? { codigo: "sem_teto", fontes: [] }
          : await processar(ambiente, configuracao, pedido, teto);
    }
  } catch (erro) {
    if (erro instanceof Recusa && erro.codigo === "aceite_pendente") {
      resultado = { codigo: "aceite_pendente", fontes: [] };
    }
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
