/**
 * O que todo conector tem de cumprir, o simulador e os de verdade. Cada um traz a sua bancada:
 * o conector ligado a uma origem falsa que o teste enxerga e sabe fazer falhar.
 */
import { describe, expect, it } from "vitest";
import type { Conector, PedidoExterno } from "../operacao.ts";
import type { Simulador } from "../simulador.ts";

export type FalhaDaOrigem =
  | "sem_permissao"
  | "limite_de_uso"
  | "grava_sem_responder"
  | "nao_grava_sem_responder"
  /** Não responde, e grava o mais tarde que o provedor de verdade poderia gravar. */
  | "grava_tarde";

export interface Bancada {
  conector: Conector;
  /** Um pedido válido para o estado atual da origem. */
  pedido(): Promise<PedidoExterno>;
  /**
   * A escrita muda o estado de um registro que já existe, e não cria nada: repetir o mesmo valor
   * não duplica. A prova é o estado pedido estar lá, e não a chave do pedido.
   */
  porEstado?: true;
  /** Quantas vezes a origem recebeu pedido de escrita, e quantas vezes gravou. */
  contar(): Promise<{ chamadas: number; gravacoes: number }>;
  /** Outra pessoa altera o alvo do último pedido. */
  mudarNaOrigem(): Promise<void>;
  /** Vale para a próxima escrita. */
  falhar(falha: FalhaDaOrigem): void;
  /** O relógio da origem falsa, em milissegundos. */
  relogio(): number;
  /** Anda o relógio da origem; o que estava atrasado é gravado na hora dele. */
  passarTempo(ms: number): Promise<void>;
  /** Quando a origem fez a última gravação, pelo relógio dela. Nulo: nunca gravou. */
  ultimaGravacao(): Promise<number | null>;
}

export function bancadaDoSimulador(simulador: Simulador): Bancada {
  const [conta, alvo] = ["conta-1", "tarefa-1"];
  return {
    conector: simulador,
    pedido: async () => ({
      chave: "pedido-1",
      tipo: "tarefa.alterar",
      titular: "titular-1",
      conta,
      alvo,
      mudancas: [{ campo: "Status", antes: "Aberta", depois: "Concluída" }],
      versaoObservada: simulador.ler(conta, alvo).versao,
    }),
    contar: async () => ({
      chamadas: simulador.chamadas.length,
      gravacoes: simulador.gravacoes.length,
    }),
    mudarNaOrigem: async () => simulador.mudar(conta, alvo, { Status: "Em revisão" }),
    falhar: (falha) => simulador.programar(falha),
    relogio: () => simulador.relogio(),
    passarTempo: async (ms) => simulador.passarTempo(ms),
    ultimaGravacao: async () => simulador.gravacoes.at(-1)?.em ?? null,
  };
}

const sinal = () => AbortSignal.timeout(5_000);
/** Bem além de qualquer prazo que se declare. */
const MUITO = 7 * 24 * 60 * 60_000;

type Prova = readonly [nome: string, provar: (bancada: Bancada) => Promise<void>];

const semGravar =
  (falha: "sem_permissao" | "limite_de_uso") =>
  async (bancada: Bancada): Promise<void> => {
    const pedido = await bancada.pedido();
    bancada.falhar(falha);

    expect(await bancada.conector.executar(pedido, sinal())).toMatchObject({ situacao: falha });
    expect(await bancada.contar()).toEqual({ chamadas: 1, gravacoes: 0 });
  };

const PROVAS: readonly Prova[] = [
  [
    "grava uma vez, responde e depois encontra o que gravou",
    async (bancada) => {
      const { conector } = bancada;
      const pedido = await bancada.pedido();

      expect(await conector.executar(pedido, sinal())).toEqual({ situacao: "feito" });
      expect(await conector.conferir(pedido, sinal())).toEqual({ situacao: "encontrado" });
      expect(await bancada.contar()).toEqual({ chamadas: 1, gravacoes: 1 });
    },
  ],
  [
    "a gravação de um pedido não prova outro",
    async (bancada) => {
      const { conector } = bancada;
      const pedido = await bancada.pedido();
      await conector.executar(pedido, sinal());

      const outro = {
        ...pedido,
        chave: `${pedido.chave}-outro`,
        // Onde a prova é o estado, outro pedido é o que pede outro estado.
        ...(bancada.porEstado && {
          mudancas: pedido.mudancas.map((m) => ({ ...m, depois: `${m.depois} e mais` })),
        }),
      };

      expect((await conector.conferir(outro, sinal())).situacao).not.toBe("encontrado");
    },
  ],
  [
    "conferir nunca grava nem chama a escrita",
    async (bancada) => {
      const conferencia = await bancada.conector.conferir(await bancada.pedido(), sinal());

      expect(conferencia.situacao).not.toBe("encontrado");
      expect(await bancada.contar()).toEqual({ chamadas: 0, gravacoes: 0 });
    },
  ],
  [
    "origem que mudou não é sobrescrita, e a resposta traz o que está lá",
    async (bancada) => {
      const pedido = await bancada.pedido();
      await bancada.mudarNaOrigem();

      const resposta = await bancada.conector.executar(pedido, sinal());

      expect(resposta).toMatchObject({ situacao: "versao_mudou" });
      if (resposta.situacao !== "versao_mudou") return;
      expect(resposta.versao).not.toBe(pedido.versaoObservada);
      expect(Object.keys(resposta.atual)).toEqual(pedido.mudancas.map((m) => m.campo));
      // Quem lê antes de gravar, por a origem não ter escrita condicional, nem chega a pedir.
      const { chamadas, gravacoes } = await bancada.contar();
      expect(gravacoes).toBe(0);
      expect(chamadas).toBeLessThanOrEqual(1);
    },
  ],
  ["sem_permissao: diz o motivo e nada é gravado", semGravar("sem_permissao")],
  ["limite_de_uso: diz o motivo e nada é gravado", semGravar("limite_de_uso")],
  [
    "gravou e não respondeu: lança, sem tentar de novo, e não diz que nada mudou",
    async (bancada) => {
      const { conector } = bancada;
      const pedido = await bancada.pedido();
      bancada.falhar("grava_sem_responder");

      await expect(conector.executar(pedido, sinal())).rejects.toThrow();
      expect((await conector.conferir(pedido, sinal())).situacao).not.toBe("nada_mudou");
      expect(await bancada.contar()).toEqual({ chamadas: 1, gravacoes: 1 });
    },
  ],
  [
    "não gravou e não respondeu: lança e não diz que encontrou",
    async (bancada) => {
      const { conector } = bancada;
      const pedido = await bancada.pedido();
      bancada.falhar("nao_grava_sem_responder");

      await expect(conector.executar(pedido, sinal())).rejects.toThrow();
      expect((await conector.conferir(pedido, sinal())).situacao).not.toBe("encontrado");
      expect(await bancada.contar()).toEqual({ chamadas: 1, gravacoes: 0 });
    },
  ],
  [
    "nenhuma gravação passa do prazo que o conector declara",
    async (bancada) => {
      const { conector } = bancada;
      const pedido = await bancada.pedido();
      bancada.falhar("grava_tarde");
      await expect(conector.executar(pedido, sinal())).rejects.toThrow();
      const fimDaChamada = bancada.relogio();
      expect((await conector.conferir(pedido, sinal())).situacao).not.toBe("encontrado");

      await bancada.passarTempo(MUITO);

      expect(await bancada.contar()).toEqual({ chamadas: 1, gravacoes: 1 });
      expect(await conector.conferir(pedido, sinal())).toEqual({ situacao: "encontrado" });
      // Sem prazo declarado, a ausência nunca prova, e não há o que medir.
      if (conector.gravaAteMs === null) return;
      const levou = ((await bancada.ultimaGravacao()) as number) - fimDaChamada;
      expect(levou).toBeLessThanOrEqual(conector.gravaAteMs);
    },
  ],
];

export function bateriaDeConector(nome: string, montar: () => Promise<Bancada>) {
  describe(`bateria de conector: ${nome}`, () => {
    for (const [prova, provar] of PROVAS) {
      it(prova, async () => provar(await montar()));
    }
  });
}

/** Os nomes das provas em que este conector não passa: para testar a própria bateria. */
export async function reprovadas(montar: () => Promise<Bancada>) {
  const nomes: string[] = [];
  for (const [prova, provar] of PROVAS) {
    try {
      await provar(await montar());
    } catch {
      nomes.push(prova);
    }
  }
  return nomes;
}
