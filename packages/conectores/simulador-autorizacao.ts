/**
 * O provedor de faz de conta das conexões: contas, consentimento, troca com PKCE, renovação
 * que gira a credencial e revogação, com roteiro de falhas. Só dados sintéticos.
 */
import { createHash, randomBytes } from "node:crypto";
import type {
  Autorizador,
  MotivoDoProvedor,
  RespostaDaRenovacao,
  RespostaDaTroca,
} from "./autorizacao.ts";

export type Operacao = "trocar" | "renovar" | "revogar";

/** O que a próxima chamada faz. Sem roteiro, responde. */
export type Comportamento =
  | "responde"
  /** Não faz nada e devolve um erro com o texto cru do provedor. */
  | "falha"
  /** Faz o efeito, e a resposta não chega. */
  | "resposta_perdida"
  | "fora_do_contrato"
  | { esperar: Promise<unknown> };

export interface ContaSimulada {
  id: string;
  rotulo: string;
}

interface Autorizacao {
  conta: ContaSimulada;
  escopos: readonly string[];
  renovacao: string;
  /** A trocada na última renovação. */
  anterior: string | null;
  acessos: Set<string>;
  perdida: MotivoDoProvedor | null;
}

export interface ProvedorSimulado extends Autorizador {
  /** A pessoa decide na tela do provedor. Devolve o endereço para onde o navegador volta. */
  decidir(
    endereco: string,
    decisao: { conta: ContaSimulada; escopos?: readonly string[] } | "recusar",
  ): string;
  programar(operacao: Operacao, ...comportamentos: Comportamento[]): void;
  chamadas: Record<Operacao, number>;
  /** Como quem tira o acesso no site do provedor, ou como o provedor que o deixa vencer. */
  perder(conta: string, motivo: MotivoDoProvedor): void;
  /** O provedor ainda aceita este acesso? */
  aceita(acesso: string): boolean;
  /** Toda credencial já emitida: o que não pode aparecer em lugar nenhum. */
  emitidas: string[];
}

export interface OpcoesDoProvedorSimulado {
  /** Onde fica a tela de consentimento dele. */
  endereco: string;
  validadeSegundos?: number;
  /** Aceita a credencial de renovação anterior, como quem tolera a resposta perdida. */
  toleraRepeticao?: boolean;
}

/** O erro cru de um provedor de verdade, que costuma repetir o que recebeu. */
export class ErroDoProvedor extends Error {
  constructor(recebido: string) {
    super(`invalid_request: ${recebido}`);
    this.name = "ErroDoProvedor";
  }
}

const sortear = () => randomBytes(24).toString("base64url");

export function criarProvedorSimulado({
  endereco,
  validadeSegundos = 3600,
  toleraRepeticao = true,
}: OpcoesDoProvedorSimulado): ProvedorSimulado {
  const autorizacoes: Autorizacao[] = [];
  const codigos = new Map<
    string,
    { desafio: string; retorno: string; escopos: readonly string[]; conta: ContaSimulada }
  >();
  const roteiro: Record<Operacao, Comportamento[]> = { trocar: [], renovar: [], revogar: [] };
  const chamadas: Record<Operacao, number> = { trocar: 0, renovar: 0, revogar: 0 };
  const emitidas: string[] = [];

  function emitir(tipo: "acesso" | "renovacao") {
    const credencial = `segredo-simulado-${tipo}-${sortear()}`;
    emitidas.push(credencial);
    return credencial;
  }

  /** O roteiro em volta do efeito: antes, no lugar ou depois dele. */
  async function atender<T>(
    operacao: Operacao,
    sinal: AbortSignal,
    recebido: string,
    efeito: () => T,
  ): Promise<T> {
    chamadas[operacao] += 1;
    const comportamento = roteiro[operacao].shift() ?? "responde";
    sinal.throwIfAborted();
    if (comportamento === "falha") throw new ErroDoProvedor(recebido);
    if (typeof comportamento === "object") {
      await Promise.race([
        comportamento.esperar,
        new Promise((_, recusar) =>
          sinal.addEventListener("abort", () => recusar(sinal.reason), { once: true }),
        ),
      ]);
    }
    const resposta = efeito();
    if (comportamento === "resposta_perdida") throw new ErroDoProvedor(recebido);
    if (comportamento === "fora_do_contrato") {
      return { situacao: "novidade", access_token: recebido } as T;
    }
    return resposta;
  }

  return {
    chamadas,
    emitidas,
    programar(operacao, ...comportamentos) {
      roteiro[operacao].push(...comportamentos);
    },
    perder(conta, motivo) {
      for (const autorizacao of autorizacoes) {
        if (autorizacao.conta.id === conta) autorizacao.perdida ??= motivo;
      }
    },
    aceita: (acesso) => autorizacoes.some((a) => !a.perdida && a.acessos.has(acesso)),

    enderecoDeAutorizacao({ estado, desafio, retorno, escopos }) {
      const parametros = new URLSearchParams({
        response_type: "code",
        state: estado,
        code_challenge: desafio,
        code_challenge_method: "S256",
        redirect_uri: retorno,
        scope: escopos.join(" "),
      });
      return `${endereco}?${parametros}`;
    },

    decidir(pedido, decisao) {
      const parametros = new URL(pedido).searchParams;
      const volta = new URL(parametros.get("redirect_uri") as string);
      volta.searchParams.set("state", parametros.get("state") as string);
      if (decisao === "recusar") {
        volta.searchParams.set("error", "access_denied");
        volta.searchParams.set("error_description", "The user denied the request.");
        return volta.toString();
      }
      if (parametros.get("code_challenge_method") !== "S256") throw new ErroDoProvedor("sem PKCE");
      const pedidos = (parametros.get("scope") as string).split(" ");
      const codigo = sortear();
      codigos.set(codigo, {
        desafio: parametros.get("code_challenge") as string,
        retorno: parametros.get("redirect_uri") as string,
        // Só o que foi pedido e a pessoa deixou.
        escopos: (decisao.escopos ?? pedidos).filter((escopo) => pedidos.includes(escopo)),
        conta: decisao.conta,
      });
      volta.searchParams.set("code", codigo);
      return volta.toString();
    },

    trocar({ codigo, verificador, retorno }, sinal) {
      return atender<RespostaDaTroca>("trocar", sinal, `${codigo} ${verificador}`, () => {
        const pedido = codigos.get(codigo);
        codigos.delete(codigo);
        const resumo = createHash("sha256").update(verificador).digest("base64url");
        if (!pedido || pedido.desafio !== resumo || pedido.retorno !== retorno) {
          return { situacao: "recusado" };
        }
        const acesso = emitir("acesso");
        const renovacao = emitir("renovacao");
        autorizacoes.push({
          conta: pedido.conta,
          escopos: pedido.escopos,
          renovacao,
          anterior: null,
          acessos: new Set([acesso]),
          perdida: null,
        });
        return {
          situacao: "concedido",
          identidade: { ...pedido.conta },
          escopos: pedido.escopos,
          acesso,
          renovacao,
          validadeSegundos,
        };
      });
    },

    renovar(renovacao, sinal) {
      return atender<RespostaDaRenovacao>("renovar", sinal, renovacao, () => {
        const autorizacao = autorizacoes.find(
          (a) => a.renovacao === renovacao || (toleraRepeticao && a.anterior === renovacao),
        );
        if (!autorizacao) return { situacao: "precisa_reconectar", motivo: "expirada" };
        if (autorizacao.perdida) {
          return { situacao: "precisa_reconectar", motivo: autorizacao.perdida };
        }
        const acesso = emitir("acesso");
        autorizacao.anterior = renovacao;
        autorizacao.renovacao = emitir("renovacao");
        autorizacao.acessos.add(acesso);
        return {
          situacao: "renovado",
          acesso,
          renovacao: autorizacao.renovacao,
          validadeSegundos,
        };
      });
    },

    revogar({ acesso, renovacao }, sinal) {
      return atender<void>("revogar", sinal, `${acesso} ${renovacao}`, () => {
        for (const autorizacao of autorizacoes) {
          if (
            autorizacao.acessos.has(acesso) ||
            autorizacao.renovacao === renovacao ||
            autorizacao.anterior === renovacao
          ) {
            autorizacao.perdida ??= "revogada";
          }
        }
      });
    },
  };
}
