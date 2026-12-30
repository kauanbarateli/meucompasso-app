import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import type { Relogio } from "@app/base/relogio";
import type { Fuso } from "@app/base/tempo";
import type { ProvedorDeIa, TrechoDaIa } from "@app/conectores/ia";
import { contaComAceite, Recusa } from "@app/servidor/api";
import type { Banco } from "@app/servidor/banco";
import { desativadoPelaPessoa } from "@app/servidor/interruptores";
import { type Contexto, type LeitorDeConta, travarContadorDeMudancas } from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import {
  centavosDoCusto,
  chaveDaFonte,
  conferirFontes,
  type Fonte,
  reservarNoTeto,
} from "../dominio.ts";
import type { IntegracaoDePropostas } from "./conversas.ts";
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
  fontes: readonly {
    fonte: Fonte;
    registros: readonly Id[];
    /** Lê menos que a fonte inteira, com a mesma autorização dela. */
    ler?(contexto: Contexto): Promise<string | readonly string[] | null>;
  }[];
  /** O envio livre é idempotente e distingue o pedido do conteúdo. */
  pergunta?: string;
  /** A sessão real do pedido, entregue pela rota autenticada. */
  acesso?: Pick<Contexto, "doAplicativo" | "temCapacidade" | "alcanca">;
  idDoEnvio?: Id;
  operacao?: "resumo_reuniao" | "tarefas_reuniao" | "pergunta_livre";
  contagemConferida?: number;
  /** Recorte mínimo obtido da mesma fonte de hoje do Painel. */
  dadosDeHoje?: ReadonlyMap<Id, { titulo: string; hora: string | null }>;
  fonteLiberada?: (modulo: string) => Promise<boolean>;
  acoesDisponiveis?: Awaited<ReturnType<IntegracaoDePropostas["acoesDisponiveis"]>>;
  maximoEmCentavos?: number;
  /** Confere o estado da origem sob a trava do titular, antes da reserva e do envio. */
  podeEnviar?(contexto: Contexto, carga: readonly { texto: string }[]): Promise<boolean>;
  relatarFonte?(titulo: string, motivo: "parcial" | "não coube"): void;
  /** Entrega a confirmação para a transação que conclui o trabalho e verifica sua posse. */
  adiar?(confirmar: (contexto: Contexto) => Promise<boolean>): void;
  interpretar(texto: string, lidos: readonly { fonte: Fonte; registro: Id }[]): T | null;
  /** Só grava no banco, na transação que conferiu novamente as permissões. */
  gravar(contexto: Contexto, resposta: T): Promise<void>;
}

type Codigo =
  | "gravado"
  | "preparado"
  | "indisponivel"
  | "sem_teto"
  | "sem_fontes"
  | "fonte_repetida"
  | "aceite_pendente"
  | "descartado"
  | "teto_atingido"
  | "resposta_invalida"
  | "provedor_indisponivel"
  | "custo_alterado";
export interface ResultadoDaIa {
  codigo: Codigo;
  fontes: readonly Fonte[];
}

type TrechoConferido = {
  texto: string;
  fonte: Fonte;
  versao: number;
  geracao: number | null;
  registro?: Id;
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
  acesso?: PedidoDaIa<unknown>["acesso"],
): Contexto {
  return { banco, titular, fuso, agora: ambiente.relogio.agora(), ...acesso };
}

export type PedidoDePrevisao = Pick<
  PedidoDaIa<unknown>,
  | "titular"
  | "fuso"
  | "fontes"
  | "pergunta"
  | "acesso"
  | "dadosDeHoje"
  | "fonteLiberada"
  | "relatarFonte"
>;

async function montarTrechos(ambiente: AmbienteDaIa, pedido: PedidoDePrevisao) {
  return ambiente.banco.lerComoPessoa(pedido.titular, async (banco) => {
    const contexto = visao(ambiente, pedido.titular, pedido.fuso, banco, pedido.acesso);
    await contaComAceite(ambiente, banco, pedido.titular);
    const disponiveis = await autorizadas(ambiente, contexto, false);
    const entradas = new Map(pedido.fontes.map((item) => [chaveDaFonte(item.fonte), item]));
    const selecionadas = conferirFontes(
      pedido.fontes.map(({ fonte }) => fonte),
      new Map([...disponiveis].map(([chave, { versao }]) => [chave, versao])),
    );
    const trechos: TrechoConferido[] = [];
    const fontesAutorizadas: TrechoConferido[] = [];
    for (const { fonte, versao } of selecionadas) {
      const chave = chaveDaFonte(fonte);
      const disponivel = disponiveis.get(chave);
      const entrada = entradas.get(chave);
      if (!disponivel?.ler || !entrada) continue;
      if (pedido.pergunta !== undefined) {
        if (
          !disponivel.acesso ||
          contexto.alcanca?.(disponivel.acesso) !== true ||
          !disponivel.modulo
        )
          continue;
        if (await desativadoPelaPessoa(contexto, disponivel.modulo)) continue;
        if (pedido.fonteLiberada && !(await pedido.fonteLiberada(disponivel.modulo))) continue;
      }
      if (pedido.pergunta !== undefined) {
        const inicioDaFonte = trechos.length;
        const inicioDasAutorizadas = fontesAutorizadas.length;
        try {
          const procurados = pedido.dadosDeHoje
            ? entrada.registros
            : disponivel.procurar
              ? await disponivel.procurar(contexto, pedido.pergunta)
              : entrada.registros;
          fontesAutorizadas.push({ texto: "", fonte, versao, geracao: disponivel.geracao });
          const registros = "registros" in procurados ? procurados.registros : procurados;
          if ("registros" in procurados && procurados.parcial)
            pedido.relatarFonte?.(disponivel.titulo, "parcial");
          for (const registro of new Set(registros)) {
            const hoje = pedido.dadosDeHoje?.get(registro);
            const referencia = hoje && (await disponivel.referenciar?.(contexto, registro));
            const texto = pedido.dadosDeHoje
              ? hoje && referencia
                ? JSON.stringify(hoje)
                : null
              : await disponivel.ler(contexto, [registro], pedido.pergunta);
            for (const parte of typeof texto === "string" ? [texto] : (texto ?? [])) {
              if (parte)
                trechos.push({
                  texto: parte,
                  fonte: disponivel.fonte,
                  versao,
                  geracao: disponivel.geracao,
                  registro,
                });
            }
          }
        } catch {
          trechos.splice(inicioDaFonte);
          fontesAutorizadas.splice(inicioDasAutorizadas);
          pedido.relatarFonte?.(disponivel.titulo, "não coube");
        }
      } else {
        const texto = await (entrada.ler
          ? entrada.ler(contexto)
          : disponivel.ler(contexto, entrada.registros));
        for (const parte of typeof texto === "string" ? [texto] : (texto ?? [])) {
          if (parte)
            trechos.push({
              texto: parte,
              fonte: disponivel.fonte,
              versao,
              geracao: disponivel.geracao,
            });
        }
      }
    }
    return { trechos, fontesAutorizadas };
  });
}

async function continuamAutorizadas(
  ambiente: AmbienteDaIa,
  contexto: Contexto,
  trechos: readonly TrechoConferido[],
  perguntaLivre: boolean,
  fonteLiberada?: (modulo: string) => Promise<boolean>,
) {
  const atuais = await autorizadas(ambiente, contexto, true);
  for (const { fonte, versao, geracao } of trechos) {
    const atual = atuais.get(chaveDaFonte(fonte));
    if (atual?.versao !== versao || atual.geracao !== geracao) return false;
    if (perguntaLivre) {
      if (!atual.modulo || !atual.acesso || contexto.alcanca?.(atual.acesso) !== true) return false;
      if (await desativadoPelaPessoa(contexto, atual.modulo)) return false;
      if (fonteLiberada && !(await fonteLiberada(atual.modulo))) return false;
    }
  }
  return true;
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
  operacao?: "resumo_reuniao" | "tarefas_reuniao" | "pergunta_livre",
): Promise<RespostaDoProvedor> {
  const sinal = AbortSignal.timeout(prazoMs);
  try {
    return await new Promise((resolver, rejeitar) => {
      const parar = () => rejeitar(sinal.reason);
      sinal.addEventListener("abort", parar, { once: true });
      void provedor
        .chamar(trechos, sinal, operacao ? { operacao } : undefined)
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
      fazer(visao(ambiente, pedido.titular, pedido.fuso, transacao, pedido.acesso)),
    );
  const { trechos, fontesAutorizadas } = await montarTrechos(ambiente, pedido);
  const semRegistros = !trechos.length && pedido.operacao === "pergunta_livre";
  if (!trechos.length && (!semRegistros || !fontesAutorizadas.length))
    return { codigo: "sem_fontes", fontes: [] };
  // Mesmo sem dados, a autorização que permite enviar a pergunta precisa continuar válida.
  const conferirAutorizacoes = async (contexto: Contexto) => {
    if (!semRegistros)
      return continuamAutorizadas(
        ambiente,
        contexto,
        trechos,
        pedido.pergunta !== undefined,
        pedido.fonteLiberada,
      );
    for (const fonte of fontesAutorizadas) {
      if (await continuamAutorizadas(ambiente, contexto, [fonte], true, pedido.fonteLiberada))
        return true;
    }
    return false;
  };

  const carga: TrechoDaIa[] =
    pedido.pergunta === undefined
      ? trechos.map(({ texto }) => ({ texto }))
      : [
          { tipo: "pergunta", texto: pedido.pergunta },
          ...(pedido.contagemConferida !== undefined
            ? [{ tipo: "contagem" as const, texto: String(pedido.contagemConferida) }]
            : []),
          ...(pedido.acoesDisponiveis?.length
            ? [
                {
                  tipo: "acoes_disponiveis" as const,
                  texto: JSON.stringify(pedido.acoesDisponiveis),
                },
              ]
            : []),
          ...trechos.map(({ texto, fonte, registro }) => ({
            tipo: "conteudo" as const,
            texto,
            fonte: chaveDaFonte(fonte),
            ...(registro && { registro }),
          })),
        ];
  const fontesLidas = semRegistros ? fontesAutorizadas : trechos;
  const fontes = [
    ...new Map(fontesLidas.map(({ fonte }) => [chaveDaFonte(fonte), fonte])).values(),
  ];
  const reserva = centavosDoCusto(milionesimos.parse(configuracao.provedor.reservar(carga)));
  if (pedido.maximoEmCentavos !== undefined && reserva > pedido.maximoEmCentavos)
    return { codigo: "custo_alterado", fontes: [] };
  const id = pedido.idDoEnvio ?? ids.novo();
  const despacho: { resposta?: Promise<RespostaDoProvedor> } = {};
  let confirmado = false;
  let reservou = false;
  let cancelar = true;
  try {
    const reservaInicial = await naConta(async (contexto) => {
      if (pedido.podeEnviar) {
        await travarContadorDeMudancas(contexto);
        if (!(await pedido.podeEnviar(contexto, carga))) return { codigo: "descartado" as const };
      }
      return (await reservarUso(contexto, id, fontes, teto, reserva))
        ? { codigo: "reservado" as const, mes: mesDaIa(contexto) }
        : { codigo: "teto_atingido" as const };
    });
    if (reservaInicial.codigo !== "reservado") {
      cancelar = false;
      return { codigo: reservaInicial.codigo, fontes: [] };
    }
    reservou = true;
    const mes = reservaInicial.mes;
    // Este marcador precisa estar confirmado antes de uma chamada que o banco não desfaz.
    if (
      !(await naConta(async (contexto) => {
        if (pedido.podeEnviar) {
          await travarContadorDeMudancas(contexto);
          if (!(await pedido.podeEnviar(contexto, carga))) return false;
        }
        return marcarDespacho(contexto, id);
      }))
    ) {
      return { codigo: "descartado", fontes: [] };
    }

    const recusa = await naConta(async (contexto) => {
      if (pedido.podeEnviar || pedido.pergunta !== undefined)
        await travarContadorDeMudancas(contexto);
      await travarOrcamento(contexto);
      await contaComAceite(ambiente, contexto.banco, pedido.titular);
      if ((await comprometido(contexto, mes)) > teto) return "teto_atingido";
      if (pedido.podeEnviar && !(await pedido.podeEnviar(contexto, carga))) return "descartado";
      if (
        !(await conferirAutorizacoes({ ...contexto, ...pedido.acesso })) ||
        mes !== ambiente.relogio.agora().slice(0, 7)
      )
        return "descartado";

      // Inicia sob as travas. A transação termina sem esperar pela resposta do provedor.
      despacho.resposta = chamar(
        configuracao.provedor,
        carga,
        configuracao.prazoMs ?? 10_000,
        pedido.operacao,
      );
      return null;
    });
    if (recusa) return { codigo: recusa, fontes: [] };
    confirmado = true;
  } catch (erro) {
    // A confirmação pode falhar depois de o transporte iniciar. O custo ainda deve ser acertado.
    if (!despacho.resposta) throw erro;
  } finally {
    if (cancelar && reservou && !despacho.resposta) {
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
    const lidos = trechos.flatMap(({ fonte, registro }) => (registro ? [{ fonte, registro }] : []));
    const interpretada = pedido.interpretar(resposta.data.texto, lidos);
    if (interpretada === null) return { codigo: "resposta_invalida", fontes };
    const confirmar = async (contexto: Contexto) => {
      if (contexto.titular !== pedido.titular) return false;
      await travarContadorDeMudancas(contexto);
      await contaComAceite(ambiente, contexto.banco, pedido.titular);
      if (!(await conferirAutorizacoes({ ...contexto, ...pedido.acesso }))) return false;
      await pedido.gravar(contexto, interpretada);
      return true;
    };
    if (pedido.adiar) {
      pedido.adiar(confirmar);
      return { codigo: "preparado", fontes };
    }
    return await naConta(async (contexto) => {
      await sql`SET LOCAL transaction_timeout = 0`.execute(contexto.banco);
      await sql`SET LOCAL transaction_timeout = '3s'`.execute(contexto.banco);
      return { codigo: (await confirmar(contexto)) ? "gravado" : "descartado", fontes };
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
      pedido.contagemConferida !== undefined &&
      (!Number.isSafeInteger(pedido.contagemConferida) || pedido.contagemConferida < 0)
    ) {
      resultado = { codigo: "resposta_invalida", fontes: [] };
    } else if (pedido.pergunta !== undefined && pedido.acesso?.doAplicativo !== true) {
      resultado = { codigo: "sem_fontes", fontes: [] };
    } else if (
      pedido.pergunta !== undefined &&
      (pedido.pergunta.length < 1 || pedido.pergunta.length > 2000)
    ) {
      resultado = { codigo: "resposta_invalida", fontes: [] };
    } else if (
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

/** Só calcula o teto local depois de conferir o aceite e a permissão de cada fonte. */
export async function preverIa(ambiente: AmbienteDaIa, pedido: PedidoDePrevisao) {
  if (!ambiente.configuracao) return { codigo: "indisponivel" as const };
  if (ambiente.configuracao.tetoEmCentavos === null) return { codigo: "sem_teto" as const };
  if (new Set(pedido.fontes.map(({ fonte }) => chaveDaFonte(fonte))).size !== pedido.fontes.length)
    return { codigo: "fonte_repetida" as const };
  try {
    const { trechos } = await montarTrechos(ambiente, pedido);
    if (!trechos.length) return { codigo: "sem_fontes" as const };
    const carga = trechos.map(({ texto }) => ({ texto }));
    const centavos = centavosDoCusto(
      milionesimos.parse(ambiente.configuracao.provedor.reservar(carga)),
    );
    const teto = ambiente.configuracao.tetoEmCentavos;
    const cabe = await ambiente.banco.lerComoPessoa(pedido.titular, async (banco) => {
      const contexto = visao(ambiente, pedido.titular, pedido.fuso, banco);
      return reservarNoTeto(teto, await comprometido(contexto, mesDaIa(contexto)), centavos);
    });
    if (cabe !== "reservado") return { codigo: "teto_atingido" as const };
    return { codigo: "disponivel" as const, centavos, partes: carga.length };
  } catch (erro) {
    return {
      codigo:
        erro instanceof Recusa && erro.codigo === "aceite_pendente"
          ? ("aceite_pendente" as const)
          : ("indisponivel" as const),
    };
  }
}
