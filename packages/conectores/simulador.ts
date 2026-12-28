/**
 * O provedor de faz de conta: uma origem em memória com roteiro de falhas. Não reconhece
 * pedido repetido de propósito: uma segunda chamada deixa uma segunda gravação à vista.
 */
import type { Conector, Conferencia, PedidoExterno, RespostaExterna } from "./operacao.ts";

/** O que a próxima escrita faz. Sem roteiro, responde. */
export type Comportamento =
  | "responde"
  | "sem_permissao"
  | "nao_enviado"
  | "versao_mudou"
  | "limite_de_uso"
  | "grava_sem_responder"
  | "nao_grava_sem_responder"
  /** Não responde agora, e grava quando `gravarAtrasadas` for chamado. */
  | "grava_tarde"
  /** Provedor lento: grava e responde quando a promessa resolver. */
  | { esperar: Promise<unknown> };

export type ComportamentoDaConferencia =
  "confere" | "nao_sabe" | "falha" | { esperar: Promise<unknown> };

export interface Gravacao {
  chave: string;
  conta: string;
  alvo: string;
  campos: Record<string, string | null>;
  /** Quando, pelo relógio da origem. */
  em: number;
}

interface NaOrigem {
  versao: number;
  campos: Record<string, string | null>;
}

export interface Simulador extends Conector {
  /** Cada pedido de escrita recebido, gravado ou não. */
  chamadas: PedidoExterno[];
  conferencias: PedidoExterno[];
  gravacoes: Gravacao[];
  /** Cada conta conectada tem os seus objetos, como em um provedor de verdade. */
  ler(conta: string, alvo: string): { versao: string; campos: Record<string, string | null> };
  /** Outra pessoa altera a origem. */
  mudar(conta: string, alvo: string, campos: Record<string, string | null>): void;
  programar(...comportamentos: Comportamento[]): void;
  programarConferencia(...comportamentos: ComportamentoDaConferencia[]): void;
  /** O relógio da origem, em milissegundos. */
  relogio(): number;
  /** Anda o relógio; o que estava atrasado é gravado na hora dele. */
  passarTempo(ms: number): void;
  /** Anda o relógio até gravar tudo o que está atrasado. */
  gravarAtrasadas(): void;
}

export class RespostaPerdida extends Error {
  constructor() {
    super("Sem resposta do provedor.");
    this.name = "RespostaPerdida";
  }
}

const desistencia = (sinal: AbortSignal) =>
  new Promise<never>((_, recusar) => {
    const desistir = () => recusar(new RespostaPerdida());
    if (sinal.aborted) desistir();
    else sinal.addEventListener("abort", desistir, { once: true });
  });

const DIA = 24 * 60 * 60_000;

export function criarSimulador({ gravaAteMs = 60_000 as number | null } = {}): Simulador {
  const origem = new Map<string, NaOrigem>();
  const roteiro: Comportamento[] = [];
  const roteiroDaConferencia: ComportamentoDaConferencia[] = [];
  let agora = 0;
  /** A origem atrasa o quanto declara, o pior caso; sem limite declarado, um dia. */
  const atrasadas: { quando: number; gravar: () => void }[] = [];
  const chamadas: PedidoExterno[] = [];
  const conferencias: PedidoExterno[] = [];
  const gravacoes: Gravacao[] = [];

  function registro(conta: string, alvo: string) {
    const onde = JSON.stringify([conta, alvo]);
    let atual = origem.get(onde);
    if (!atual) {
      atual = { versao: 1, campos: {} };
      origem.set(onde, atual);
    }
    return atual;
  }

  function mudar(conta: string, alvo: string, campos: Record<string, string | null>) {
    const atual = registro(conta, alvo);
    Object.assign(atual.campos, campos);
    atual.versao += 1;
  }

  const mudou = ({ conta, alvo, mudancas }: PedidoExterno): RespostaExterna => {
    const { versao, campos } = registro(conta, alvo);
    return {
      situacao: "versao_mudou",
      versao: String(versao),
      atual: Object.fromEntries(mudancas.map(({ campo }) => [campo, campos[campo] ?? null])),
    };
  };

  function gravar(pedido: PedidoExterno): RespostaExterna {
    const { conta, alvo, chave, mudancas, versaoObservada } = pedido;
    if (versaoObservada !== null && versaoObservada !== String(registro(conta, alvo).versao)) {
      return mudou(pedido);
    }
    const campos = Object.fromEntries(mudancas.map(({ campo, depois }) => [campo, depois]));
    mudar(conta, alvo, campos);
    gravacoes.push({ chave, conta, alvo, campos, em: agora });
    return { situacao: "feito" };
  }

  function passarTempo(ms: number) {
    const ate = agora + ms;
    atrasadas.sort((a, b) => a.quando - b.quando);
    while (atrasadas[0] && atrasadas[0].quando <= ate) {
      const { quando, gravar: efetivar } = atrasadas.shift() as (typeof atrasadas)[number];
      agora = quando;
      efetivar();
    }
    agora = ate;
  }

  return {
    provedor: "simulador",
    gravaAteMs,
    chamadas,
    conferencias,
    gravacoes,
    mudar,
    ler(conta, alvo) {
      const { versao, campos } = registro(conta, alvo);
      return { versao: String(versao), campos: { ...campos } };
    },
    programar: (...comportamentos) => void roteiro.push(...comportamentos),
    programarConferencia: (...comportamentos) => void roteiroDaConferencia.push(...comportamentos),
    relogio: () => agora,
    passarTempo,
    gravarAtrasadas() {
      passarTempo(Math.max(0, ...atrasadas.map(({ quando }) => quando - agora)));
    },
    async executar(pedido, sinal) {
      chamadas.push(structuredClone(pedido));
      const comportamento = roteiro.shift() ?? "responde";

      if (typeof comportamento === "object") {
        // O provedor segue trabalhando mesmo que quem chamou desista de esperar.
        const resposta = comportamento.esperar.then(() => gravar(pedido));
        return Promise.race([resposta, desistencia(sinal)]);
      }
      switch (comportamento) {
        case "sem_permissao":
          return { situacao: "sem_permissao" };
        case "nao_enviado":
          return { situacao: "nao_enviado", motivo: "anexo_indisponivel" };
        case "limite_de_uso":
          return { situacao: "limite_de_uso", esperarSegundos: 60 };
        case "versao_mudou": {
          mudar(
            pedido.conta,
            pedido.alvo,
            Object.fromEntries(
              pedido.mudancas.map(({ campo }) => [campo, "Mudado por outra pessoa"]),
            ),
          );
          return mudou(pedido);
        }
        case "grava_sem_responder":
          gravar(pedido);
          throw new RespostaPerdida();
        case "nao_grava_sem_responder":
          throw new RespostaPerdida();
        case "grava_tarde":
          atrasadas.push({ quando: agora + (gravaAteMs ?? DIA), gravar: () => gravar(pedido) });
          throw new RespostaPerdida();
        default:
          return gravar(pedido);
      }
    },
    async conferir(pedido, sinal): Promise<Conferencia> {
      conferencias.push(structuredClone(pedido));
      const comportamento = roteiroDaConferencia.shift() ?? "confere";
      if (typeof comportamento === "object") {
        await Promise.race([comportamento.esperar, desistencia(sinal)]);
      } else if (comportamento === "falha") {
        throw new RespostaPerdida();
      } else if (comportamento === "nao_sabe") {
        return { situacao: "nao_da_para_provar" };
      }
      const achou = gravacoes.some(
        ({ conta, alvo, chave }) =>
          conta === pedido.conta && alvo === pedido.alvo && chave === pedido.chave,
      );
      return { situacao: achou ? "encontrado" : "nada_mudou" };
    },
  };
}
