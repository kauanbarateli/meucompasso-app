import { type Comando, FalhaDeDados, type Operacao, type Recibo } from "@app/cliente/dados";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { documentoDoTexto } from "../dominio.ts";
import { criarSalvamento, type NotaEmEdicao } from "../lib/salvamento.ts";

const nova: NotaEmEdicao = {
  id: "nota",
  version: null,
  title: "",
  content: documentoDoTexto(""),
  notebook_id: null,
};
const guardada: NotaEmEdicao = {
  ...nova,
  version: 3,
  title: "Reunião",
  content: documentoDoTexto("Antes"),
};
const escrito = (texto: string, title = "Reunião") => ({ title, content: documentoDoTexto(texto) });

/** Cada envio fica no ar até o teste responder. */
function servico() {
  const pedidos: Operacao[] = [];
  let versoes = 0;
  type Fim = Recibo["result"] | "sem_resposta" | "recusado";
  const soltar: ((fim: Fim) => void)[] = [];
  return {
    pedidos,
    novaVersao: () => `versao-${++versoes}`,
    operar: (comando: Comando, depoisDe: string | null): Operacao => ({
      ...comando,
      contract: "sync/v1",
      operation_id: `operacao-${pedidos.length + 1}`,
      after: depoisDe,
      created_at: "2026-03-16T12:00:00.000Z" as Operacao["created_at"],
    }),
    enviar(operacao: Operacao) {
      pedidos.push(operacao);
      return new Promise<Recibo>((resolver, recusar) => {
        soltar.push((fim) => {
          if (fim === "sem_resposta") {
            recusar(new FalhaDeDados("sem_resposta", "Sem conexão."));
            return;
          }
          if (fim === "recusado") {
            recusar(new FalhaDeDados("copia_trancada_com_fila", "Há alterações esperando."));
            return;
          }
          resolver({
            operation_id: operacao.operation_id,
            entity_id: operacao.entity_id,
            result: fim,
            code: null,
            message: null,
            version: fim === "applied" ? (operacao.observed_version ?? 0) + 1 : null,
          });
        });
      });
    },
    async responder(fim: Fim = "applied") {
      soltar.shift()?.(fim);
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

const abrir = (nota: NotaEmEdicao) => {
  const remoto = servico();
  const salvamento = criarSalvamento({
    ...remoto,
    nota,
    aoMudar: () => {},
  });
  return { remoto, salvamento };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("quando grava", () => {
  it("cinco segundos depois de parar de digitar", async () => {
    const { remoto, salvamento } = abrir(guardada);
    salvamento.digitar(escrito("De"));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(remoto.pedidos).toHaveLength(0);
    expect(salvamento.situacao()).toBe("salvando");

    await vi.advanceTimersByTimeAsync(1);

    expect(remoto.pedidos).toHaveLength(1);
    expect(remoto.pedidos[0]).toMatchObject({ command: "salvarNota", observed_version: 3 });
    await remoto.responder();
    expect(salvamento.situacao()).toBe("salvo");
  });

  it("a cada trinta segundos de quem não para", async () => {
    const { remoto, salvamento } = abrir(guardada);
    for (let segundo = 0; segundo < 30; segundo += 1) {
      salvamento.digitar(escrito("a".repeat(segundo + 1)));
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(remoto.pedidos).toHaveLength(1);
  });

  it("não cria a nota nova que ficou vazia", async () => {
    const { remoto, salvamento } = abrir(nova);
    salvamento.digitar(escrito("Ideia", ""));
    salvamento.digitar(escrito("", ""));

    await salvamento.salvarJa();

    expect(remoto.pedidos).toHaveLength(0);
    expect(salvamento.pendente()).toBe(false);
  });
});

describe("um envio de cada vez", () => {
  it("o que se digita durante o envio vai no seguinte, com a versão nova", async () => {
    const { remoto, salvamento } = abrir(nova);
    salvamento.digitar(escrito("Um"));
    await vi.advanceTimersByTimeAsync(5_000);
    salvamento.digitar(escrito("Um e dois"));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(remoto.pedidos).toHaveLength(1);

    await remoto.responder();

    expect(remoto.pedidos).toHaveLength(2);
    expect(remoto.pedidos[1]).toMatchObject({ command: "salvarNota", observed_version: 1 });
    expect(salvamento.rascunho().content).toBe(documentoDoTexto("Um e dois"));
    await remoto.responder();
    expect(salvamento.situacao()).toBe("salvo");
  });

  it("sem resposta, a mesma operação sai de novo antes do texto mais novo", async () => {
    const { remoto, salvamento } = abrir(guardada);
    salvamento.digitar(escrito("Um"));
    await vi.advanceTimersByTimeAsync(5_000);
    await remoto.responder("sem_resposta");
    // O pedido pode ter chegado: a nota não afirma que não foi salva.
    expect(salvamento.situacao()).toBe("sem_confirmacao");
    expect(salvamento.pendente()).toBe(true);

    salvamento.digitar(escrito("Um e dois"));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(remoto.pedidos[1]).toBe(remoto.pedidos[0]);
    await remoto.responder();
    expect(remoto.pedidos[2]).toMatchObject({ observed_version: 4 });
  });
});

describe("ao sair", () => {
  it("grava o que faltava, sem esperar o tempo", async () => {
    const { remoto, salvamento } = abrir(guardada);
    salvamento.digitar(escrito("Saindo"));

    const saida = salvamento.salvarJa();
    await remoto.responder();
    await saida;

    expect(remoto.pedidos).toHaveLength(1);
    expect(salvamento.pendente()).toBe(false);
  });

  it("sem conexão, o texto continua guardado", async () => {
    const { remoto, salvamento } = abrir(guardada);
    salvamento.digitar(escrito("Saindo"));

    const saida = salvamento.salvarJa();
    await remoto.responder("sem_resposta");
    await saida;

    expect(salvamento.rascunho().content).toBe(documentoDoTexto("Saindo"));
    expect(salvamento.pendente()).toBe(true);
  });
});

describe("mudar de caderno", () => {
  it("sai depois do texto, e o que se digita no meio espera a versão nova", async () => {
    const { remoto, salvamento } = abrir(guardada);
    salvamento.digitar(escrito("Um"));

    const mudanca = salvamento.mover("caderno");
    await remoto.responder();
    salvamento.digitar(escrito("Um e dois"));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(remoto.pedidos.map(({ command }) => command)).toEqual(["salvarNota", "organizarNota"]);
    await remoto.responder();
    expect(await mudanca).toBeNull();

    expect(remoto.pedidos[2]).toMatchObject({ command: "salvarNota", observed_version: 5 });
    expect(salvamento.caderno()).toBe("caderno");
  });
});

describe("versão antiga", () => {
  /** Digita, envia e recebe a recusa: o segundo comando fica no ar. */
  async function recusado() {
    const aberto = abrir(guardada);
    aberto.salvamento.digitar(escrito("Meu texto"));
    await vi.advanceTimersByTimeAsync(5_000);
    await aberto.remoto.responder("conflict");
    return aberto;
  }

  it("não grava por cima: o texto recusado vai num segundo comando", async () => {
    const { remoto, salvamento } = await recusado();

    expect(remoto.pedidos[1]).toMatchObject({
      command: "guardarVersaoDaNota",
      entity_id: "versao-1",
      observed_version: null,
      changes: { note_id: { next: "nota" }, content: { next: documentoDoTexto("Meu texto") } },
    });
    // Só sai do aparelho depois do recibo do segundo.
    expect(salvamento.pendente()).toBe(true);
    expect(salvamento.aParte()).toBe(false);

    await remoto.responder();
    await vi.advanceTimersByTimeAsync(60_000);
    await salvamento.salvarJa();

    expect(salvamento.pendente()).toBe(false);
    expect(salvamento.aParte()).toBe(true);
    expect(remoto.pedidos).toHaveLength(2);
  });

  it("queda entre a recusa e o segundo comando: a mesma operação sai de novo", async () => {
    const { remoto, salvamento } = await recusado();
    await remoto.responder("sem_resposta");
    expect(salvamento.pendente()).toBe(true);
    expect(salvamento.problema()?.tipo).toBe("mudou");

    const saida = salvamento.salvarJa();
    expect(remoto.pedidos[2]).toBe(remoto.pedidos[1]);
    await remoto.responder();
    await saida;

    expect(salvamento.aParte()).toBe(true);
    expect(salvamento.pendente()).toBe(false);
  });
});

describe("acima do limite", () => {
  it("não envia, explica e mantém o texto", async () => {
    const { remoto, salvamento } = abrir(guardada);
    const enorme = escrito("a".repeat(513 * 1024));
    salvamento.digitar(enorme);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(remoto.pedidos).toHaveLength(0);
    expect(salvamento.problema()?.tipo).toBe("grande");
    expect(salvamento.rascunho()).toBe(enorme);
  });
});

describe("já estava feito", () => {
  it("sem nada gravado, não adota a versão devolvida", async () => {
    const pedidos: Operacao[] = [];
    const { remoto } = abrir(guardada);
    const salvamento = criarSalvamento({
      nota: guardada,
      operar: remoto.operar,
      novaVersao: remoto.novaVersao,
      async enviar(operacao) {
        pedidos.push(operacao);
        return {
          operation_id: operacao.operation_id,
          entity_id: operacao.entity_id,
          result: "applied",
          code: null,
          message: null,
          version: 9,
          change_number: null,
        };
      },
      aoMudar: () => {},
    });
    salvamento.digitar(escrito("Antes", "Ata"));
    await salvamento.salvarJa();

    expect(salvamento.versao()).toBe(3);
    expect(salvamento.pendente()).toBe(false);
  });

  it("a nota nova não fica sendo criada de novo ao sair", async () => {
    const pedidos: Operacao[] = [];
    const { remoto } = abrir(nova);
    const salvamento = criarSalvamento({
      nota: nova,
      operar: remoto.operar,
      novaVersao: remoto.novaVersao,
      async enviar(operacao) {
        pedidos.push(operacao);
        return {
          operation_id: operacao.operation_id,
          entity_id: operacao.entity_id,
          result: "applied",
          code: null,
          message: null,
          version: 1,
          change_number: null,
        };
      },
      aoMudar: () => {},
    });
    salvamento.digitar(escrito("Ideia"));
    await salvamento.salvarJa();

    expect(pedidos).toHaveLength(1);
    expect(salvamento.pendente()).toBe(false);
  });
});

describe("reaberta com envio na fila do Mac", () => {
  it("não diz Salvo, e o texto novo sai depois do que já esperava", async () => {
    const { remoto, salvamento } = abrir({
      ...guardada,
      fila: { ultima: "operacao-antiga", parada: false },
    });
    expect(salvamento.situacao()).toBe("neste_mac");

    salvamento.digitar(escrito("Mais"));
    await vi.advanceTimersByTimeAsync(5_000);

    expect(remoto.pedidos[0]).toMatchObject({ after: "operacao-antiga" });
  });

  it("com a recusa certa, diz que não foi salvo", async () => {
    const { remoto, salvamento } = abrir(guardada);
    salvamento.digitar(escrito("Um"));
    await vi.advanceTimersByTimeAsync(5_000);
    await remoto.responder("recusado");

    expect(salvamento.situacao()).toBe("nao_salvo");
    expect(salvamento.pendente()).toBe(true);
  });

  it("com envio recusado, diz que não foi salvo e não manda por cima", async () => {
    const { remoto, salvamento } = abrir({
      ...guardada,
      fila: { ultima: "operacao-antiga", parada: true },
    });
    salvamento.digitar(escrito("Mais"));
    await vi.advanceTimersByTimeAsync(30_000);

    expect(salvamento.situacao()).toBe("nao_salvo");
    expect(remoto.pedidos).toHaveLength(0);
  });
});
